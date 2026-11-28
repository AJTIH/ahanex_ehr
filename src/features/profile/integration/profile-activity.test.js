import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import * as profileRepository from "@/features/profile/repositories/profileRepository";
import { campusId, closePool, createUserWithRole, unique } from "../../../../test-support/integration-db.js";

// The real SQL of the "Recent changes" list: which audit rows count, whose they are, and what a viewer without the sensitive keys never gets.
let CAMPUS;
let actorId;
let actorName;

beforeAll(async () => {
  CAMPUS = await campusId();
  actorId = await createUserWithRole({ roleCode: "VIEWER", campus: CAMPUS });
  [[{ display_name: actorName }]] = await db.query("SELECT display_name FROM users WHERE id = ?", [actorId]);
});
afterAll(closePool);

async function newPerson() {
  const [result] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Person")]);
  return Number(result.insertId);
}
async function audit({ entityType, entityId, summary, eventType = "UPDATE", newValues = null, actor = actorId }) {
  await db.execute(
    "INSERT INTO audit_events (actor_user_id, campus_id, event_type, entity_type, entity_id, summary, new_values) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [actor, CAMPUS, eventType, entityType, entityId, summary, newValues === null ? null : JSON.stringify(newValues)],
  );
}

describe("profileRepository.listRecentChanges", () => {
  it("lists this person's profile changes, newest first, with the actor's name and an ISO time", async () => {
    const personId = await newPerson();
    await audit({ entityType: "person_profiles", entityId: personId, summary: "Profile: personal details saved" });
    await audit({ entityType: "persons", entityId: personId, summary: "Profile languages updated" });
    await audit({ entityType: "person_relatives", entityId: 999, summary: "Profile: relative added", eventType: "CREATE", newValues: { personId, kind: "x" } });
    const rows = await profileRepository.listRecentChanges(personId);
    expect(rows.map((row) => row.summary)).toEqual(["Profile: relative added", "Profile languages updated", "Profile: personal details saved"]);
    expect(rows[0].actor).toBe(actorName);
    expect(rows[0].at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z$/);
  });

  it("never lists another person's changes, even for a row keyed by its own id", async () => {
    const mine = await newPerson();
    const theirs = await newPerson();
    await audit({ entityType: "person_profiles", entityId: theirs, summary: "Profile: personal details saved" });
    await audit({ entityType: "person_experience", entityId: 5, summary: "Profile: experience added", eventType: "CREATE", newValues: { personId: theirs } });
    expect(await profileRepository.listRecentChanges(mine)).toEqual([]);
  });

  it("ignores rows that are not profile changes: the employee screen's, reads, denials and refusals", async () => {
    const personId = await newPerson();
    await audit({ entityType: "persons", entityId: personId, summary: "Employee updated" });
    await audit({ entityType: "person_profiles", entityId: personId, summary: "Profile viewed", eventType: "SENSITIVE_READ" });
    await audit({ entityType: "person_profiles", entityId: personId, summary: "Profile: refused", eventType: "PERMISSION_DENIED" });
    expect(await profileRepository.listRecentChanges(personId)).toEqual([]);
  });

  it("statutory and bank changes appear only when the caller says both keys are held", async () => {
    const personId = await newPerson();
    await audit({ entityType: "person_statutory", entityId: personId, summary: "Profile: statutory details saved" });
    await audit({ entityType: "person_bank", entityId: personId, summary: "Profile: bank details saved" });
    await audit({ entityType: "person_profiles", entityId: personId, summary: "Profile: personal details saved" });
    expect((await profileRepository.listRecentChanges(personId)).map((row) => row.summary)).toEqual(["Profile: personal details saved"]);
    expect((await profileRepository.listRecentChanges(personId, { includeSensitive: true })).map((row) => row.summary)).toEqual([
      "Profile: personal details saved",
      "Profile: bank details saved",
      "Profile: statutory details saved",
    ]);
  });

  it("is bounded: at most the limit, never more than 20", async () => {
    const personId = await newPerson();
    for (let i = 0; i < 25; i += 1) await audit({ entityType: "person_profiles", entityId: personId, summary: `Profile: change ${i}` });
    expect(await profileRepository.listRecentChanges(personId, { limit: 3 })).toHaveLength(3);
    expect(await profileRepository.listRecentChanges(personId, { limit: 500 })).toHaveLength(20);
    expect(await profileRepository.listRecentChanges(personId)).toHaveLength(8);
  });

  it("a change made by the system (no user) is attributed to System", async () => {
    const personId = await newPerson();
    await audit({ entityType: "person_profiles", entityId: personId, summary: "Profile: personal details saved", actor: null });
    expect((await profileRepository.listRecentChanges(personId))[0].actor).toBe("System");
  });
});
