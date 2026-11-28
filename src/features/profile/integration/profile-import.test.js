import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { balanced, loadProfiles } from "../../../../scripts/hr-import/profile-load-core.mjs";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
let nextEmId = 900_000_000 + (process.pid % 1000) * 1000;
let religion; // { id, legacyId }
beforeAll(async () => {
  CAMPUS = await campusId();
  const legacyId = 800_000_000 + (process.pid % 100000);
  const [result] = await db.execute("INSERT INTO religions (campus_id, name, legacy_id) VALUES (?, ?, ?)", [CAMPUS, unique("Faith"), legacyId]);
  religion = { id: Number(result.insertId), legacyId };
});
afterAll(closePool);

// A person with one employment (Emp ID = the legacy em_id), like load-employees.mjs creates.
async function newPerson() {
  const [p] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Imported")]);
  const emId = (nextEmId += 1);
  await db.execute("INSERT INTO employments (campus_id, person_id, emp_id, started_on) VALUES (?, ?, ?, '2020-01-01')", [CAMPUS, Number(p.insertId), emId]);
  return { personId: Number(p.insertId), emId };
}

const entry = (emId, patch = {}) => ({
  emId,
  updatedAt: "2026-01-01 10:00:00",
  profile: { dateOfBirth: "1990-04-12", gender: "FEMALE", religionLegacyId: religion.legacyId, bloodLegacyId: null, phone: "0484 123456" },
  addresses: [
    { kind: "PERMANENT", line1: "House 1", line2: "Road 2", pincode: "682555", localityLegacyId: null },
    { kind: "PRESENT", line1: "House 1", line2: "Road 2", pincode: "682555", localityLegacyId: null },
  ],
  languages: [{ language: "HINDI", canRead: true, canWrite: false, canSpeak: true }, { language: "ENGLISH", canRead: true, canWrite: true, canSpeak: true }],
  issues: [],
  ...patch,
});

async function run(entries, options = {}) {
  const conn = await db.getConnection();
  try {
    await conn.query("SET time_zone = '+00:00'");
    return await loadProfiles(conn, entries, { apply: true, campusId: CAMPUS, ...options });
  } finally {
    conn.release();
  }
}
const rowsOf = async (personId) => ({
  profile: await one("SELECT * FROM person_profiles WHERE person_id = ?", [personId]),
  addresses: (await db.query("SELECT * FROM person_addresses WHERE person_id = ? ORDER BY kind", [personId]))[0],
  languages: (await db.query("SELECT * FROM person_languages WHERE person_id = ? ORDER BY language_code", [personId]))[0],
});

describe("loadProfiles", () => {
  it("a first run inserts the profile, both addresses and the languages", async () => {
    const { personId, emId } = await newPerson();
    const { counts, report } = await run([entry(emId)]);
    expect(counts).toMatchObject({ total: 1, loaded: 1 });
    expect(report[0]).toMatchObject({ person_id: personId, result: "loaded" });
    const rows = await rowsOf(personId);
    expect(rows.profile).toMatchObject({ gender: "FEMALE", religion_id: religion.id, phone: "0484 123456", created_by: null, updated_by: null });
    expect(String(rows.profile.date_of_birth)).toContain("1990");
    expect(rows.addresses.map((a) => a.kind)).toEqual(["PERMANENT", "PRESENT"]);
    expect(rows.languages.map((l) => l.language_code)).toEqual(["ENGLISH", "HINDI"]);
  });

  it("a second run changes nothing (the rows' updated_at do not move) and reports unchanged", async () => {
    const { personId, emId } = await newPerson();
    await run([entry(emId)]);
    const before = await rowsOf(personId);
    const { counts } = await run([entry(emId)]);
    expect(counts).toMatchObject({ total: 1, loaded: 0, unchanged: 1 });
    expect(await rowsOf(personId)).toEqual(before);
  });

  it("a row edited in the app (updated_by set) keeps its values and the person is skipped", async () => {
    const { personId, emId } = await newPerson();
    const user = await one("SELECT id FROM users LIMIT 1");
    await db.execute("INSERT INTO person_profiles (person_id, phone, created_by, updated_by) VALUES (?, '999', ?, ?)", [personId, user.id, user.id]);
    await db.execute("INSERT INTO person_addresses (person_id, kind, line1, updated_by) VALUES (?, 'PERMANENT', 'Typed in the app', ?)", [personId, user.id]);
    const only = entry(emId, { addresses: [{ kind: "PERMANENT", line1: "Legacy", line2: null, pincode: null, localityLegacyId: null }], languages: [] });
    const { counts, report } = await run([only]);
    expect(counts).toMatchObject({ skipped: 1, loaded: 0 });
    expect(report[0].reason).toBe("edited_in_app");
    const rows = await rowsOf(personId);
    expect(rows.profile.phone).toBe("999");
    expect(rows.addresses[0].line1).toBe("Typed in the app");
  });

  it("a plan for an Emp ID with no person is skipped without an error", async () => {
    const { counts, report } = await run([entry(nextEmId + 5000)]);
    expect(counts).toMatchObject({ total: 1, skipped: 1 });
    expect(report[0]).toMatchObject({ result: "skipped", reason: "no_person" });
  });

  it("one person failing is rejected while the next still loads, and nothing of the failed one is left", async () => {
    const bad = await newPerson();
    const good = await newPerson();
    // gender outside the column's enum makes the INSERT fail inside the transaction
    const { counts, report } = await run([entry(bad.emId, { profile: { ...entry(bad.emId).profile, gender: "NOPE" } }), entry(good.emId)]);
    expect(counts).toMatchObject({ total: 2, loaded: 1, rejected: 1 });
    expect(report.find((r) => r.person_id === bad.personId).result).toBe("rejected");
    expect((await rowsOf(bad.personId)).addresses).toHaveLength(0);
    expect((await rowsOf(good.personId)).addresses).toHaveLength(2);
    expect(balanced(counts)).toBe(true);
  });

  it("a dry run writes nothing and still reports what it would load", async () => {
    const { personId, emId } = await newPerson();
    const { counts, report } = await run([entry(emId)], { apply: false });
    expect(counts.loaded).toBe(1);
    expect(report[0].result).toBe("would load");
    expect((await rowsOf(personId)).profile).toBeNull();
  });

  it("a legacy master id the master import folded into another row maps to that row (aliases)", async () => {
    const { personId, emId } = await newPerson();
    const foldedLegacyId = religion.legacyId + 1_000_000;
    const withAlias = entry(emId, { profile: { ...entry(emId).profile, religionLegacyId: foldedLegacyId } });
    const { counts } = await run([withAlias], { aliases: { religions: new Map([[foldedLegacyId, religion.legacyId]]) } });
    expect(counts.loaded).toBe(1);
    expect((await rowsOf(personId)).profile.religion_id).toBe(religion.id);
  });

  it("two legacy employments of one person load once; the newer record wins and the difference is listed", async () => {
    const { personId, emId } = await newPerson();
    const second = (nextEmId += 1);
    await db.execute("INSERT INTO employments (campus_id, person_id, emp_id, started_on) VALUES (?, ?, ?, '2022-01-01')", [CAMPUS, personId, second]);
    const older = entry(emId, { updatedAt: "2020-01-01 00:00:00" });
    const newer = entry(second, { updatedAt: "2025-01-01 00:00:00", profile: { ...entry(second).profile, dateOfBirth: "1991-01-01" } });
    const { counts, conflicts } = await run([older, newer]);
    expect(counts).toMatchObject({ total: 1, loaded: 1 });
    expect(String((await rowsOf(personId)).profile.date_of_birth)).toContain("1991");
    expect(conflicts).toContainEqual({ person_id: personId, field: "dateOfBirth", em_ids: `${second} ${emId}` });
  });

  it("the audit row holds counts and no name, date or address text", async () => {
    const { emId } = await newPerson();
    await run([entry(emId)]);
    const audit = await one("SELECT summary, new_values FROM audit_events WHERE event_type = 'IMPORT' AND entity_type = 'persons' ORDER BY id DESC LIMIT 1");
    const text = `${audit.summary} ${JSON.stringify(audit.new_values)}`;
    for (const secret of ["House 1", "Road 2", "1990", "0484", "682555", "Imported"]) expect(text).not.toContain(secret);
    expect(text).toMatch(/\d+ people/);
  });
});
