import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";
import { makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

const { relativeService } = await import("@/features/profile/services/relativeService");
const { qualificationService } = await import("@/features/profile/services/qualificationService");
const { experienceService } = await import("@/features/profile/services/experienceService");

// The four list sections end to end against MySQL: the real repositories, the row-level lock and the audit rows.
// Persons here have no employment, which only a campus-wide actor may open (the same rule as Plan 1).
const TOKEN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
let CAMPUS;
let actor;
let levelId;
let courseId;
let otherCourseId;
let councilId;

beforeAll(async () => {
  CAMPUS = await campusId();
  const userId = await createUserWithRole({ roleCode: "SUPER_ADMIN", campus: CAMPUS });
  actor = makeActor({ id: userId, campusId: CAMPUS, permissions: ["HR.PROFILE.VIEW", "HR.PROFILE.EDIT"] });
  const insert = async (sql, values) => Number((await db.execute(sql, values))[0].insertId);
  levelId = await insert("INSERT INTO education_levels (campus_id, name) VALUES (?, ?)", [CAMPUS, unique("Level")]);
  const otherLevel = await insert("INSERT INTO education_levels (campus_id, name) VALUES (?, ?)", [CAMPUS, unique("Level")]);
  courseId = await insert("INSERT INTO courses (campus_id, education_level_id, name) VALUES (?, ?, ?)", [CAMPUS, levelId, unique("Course")]);
  otherCourseId = await insert("INSERT INTO courses (campus_id, education_level_id, name) VALUES (?, ?, ?)", [CAMPUS, otherLevel, unique("Course")]);
  councilId = await insert("INSERT INTO registration_councils (campus_id, name) VALUES (?, ?)", [CAMPUS, unique("Council")]);
});
afterAll(closePool);

async function newPerson() {
  const [result] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Person")]);
  return Number(result.insertId);
}
const auditRows = (entityType, entityId) => db.execute("SELECT event_type, summary, old_values, new_values FROM audit_events WHERE entity_type = ? AND entity_id = ? ORDER BY id", [entityType, entityId]).then(([rows]) => rows);

const relative = (patch = {}) => ({ relation: "Mother", name: "Lakshmi Nair", sex: "FEMALE", dateOfBirth: "1960-03-04", approxAge: "", mobile: "", address: "", mrdNumber: unique("mrd").replace(/_/g, "-").slice(0, 28), ...patch });

describe("relatives", () => {
  it("add -> list -> edit -> remove -> restore, with a token that moves on every write", async () => {
    const personId = await newPerson();
    const added = await relativeService.add(actor, personId, relative({ mrdNumber: "mrd-77" }));
    expect(added.updatedAt).toMatch(TOKEN);

    let rows = await relativeService.list(actor, personId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: added.id, personId, isActive: true, mrdNumber: "MRD-77", mrdVerified: false, dateOfBirth: "1960-03-04", approxAge: null, updatedAt: added.updatedAt });

    const edited = await relativeService.update(actor, personId, added.id, { ...relative({ mrdNumber: "MRD-77", name: "Lakshmi K Nair" }), expectedUpdatedAt: added.updatedAt });
    expect(Date.parse(edited.updatedAt)).toBeGreaterThan(Date.parse(added.updatedAt));

    const removed = await relativeService.deactivate(actor, personId, added.id, { expectedUpdatedAt: edited.updatedAt });
    expect(await relativeService.list(actor, personId)).toHaveLength(0);
    expect((await relativeService.list(actor, personId, { includeInactive: true })).map((row) => row.isActive)).toEqual([false]);

    await relativeService.reactivate(actor, personId, added.id, { expectedUpdatedAt: removed.updatedAt });
    expect(await relativeService.list(actor, personId)).toHaveLength(1);
  });

  it("the same MRD number twice on one person is a conflict; on another person it is fine", async () => {
    const a = await newPerson();
    const b = await newPerson();
    await relativeService.add(actor, a, relative({ mrdNumber: "SHARED-1" }));
    await expect(relativeService.add(actor, a, relative({ mrdNumber: "shared-1" }))).rejects.toMatchObject({ code: "CONFLICT", message: "This MRD number is already listed for this person." });
    await expect(relativeService.add(actor, b, relative({ mrdNumber: "SHARED-1" }))).resolves.toBeDefined();
  });

  it("a second save made on the old token is refused and writes nothing", async () => {
    const personId = await newPerson();
    const added = await relativeService.add(actor, personId, relative({ mrdNumber: "STALE-1" }));
    const first = await relativeService.update(actor, personId, added.id, { ...relative({ mrdNumber: "STALE-1", name: "First Editor" }), expectedUpdatedAt: added.updatedAt });
    expect(first.updatedAt).not.toBe(added.updatedAt);
    await expect(relativeService.update(actor, personId, added.id, { ...relative({ mrdNumber: "STALE-1", name: "Second Editor" }), expectedUpdatedAt: added.updatedAt })).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
    expect((await relativeService.list(actor, personId))[0].name).toBe("First Editor");
  });

  it("a row of ANOTHER person cannot be edited or removed through this person's profile (forged id)", async () => {
    const mine = await newPerson();
    const theirs = await newPerson();
    const row = await relativeService.add(actor, theirs, relative());
    await expect(relativeService.update(actor, mine, row.id, { ...relative(), expectedUpdatedAt: row.updatedAt })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(relativeService.deactivate(actor, mine, row.id, { expectedUpdatedAt: row.updatedAt })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await relativeService.list(actor, theirs))[0]).toMatchObject({ isActive: true, updatedAt: row.updatedAt });
  });

  it("the audit rows name the row and the changed fields but hold no personal data", async () => {
    const personId = await newPerson();
    const added = await relativeService.add(actor, personId, relative({ name: "Unique Audit Name", mrdNumber: "AUDIT-9", mobile: "9847099999" }));
    await relativeService.deactivate(actor, personId, added.id, { expectedUpdatedAt: added.updatedAt });
    const rows = await auditRows("person_relatives", added.id);
    expect(rows.map((row) => row.event_type)).toEqual(["CREATE", "UPDATE"]);
    const text = JSON.stringify(rows);
    for (const secret of ["Unique Audit Name", "AUDIT-9", "9847099999"]) expect(text).not.toContain(secret);
  });

  it("the 101st active row is refused", async () => {
    const personId = await newPerson();
    const values = Array.from({ length: 100 }, (_, i) => [personId, "Cousin", `Name ${i}`, `BULK-${i}`]);
    await db.query("INSERT INTO person_relatives (person_id, relation, name, mrd_number) VALUES ?", [values]);
    await expect(relativeService.add(actor, personId, relative())).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

describe("qualifications and registrations", () => {
  it("round trip, with the course checked against its education level", async () => {
    const personId = await newPerson();
    const input = { educationLevelId: levelId, courseId, specializationId: "", boardId: "", universityId: "", year: 2015, markOrGrade: "78%", passFail: "PASS" };
    const added = await qualificationService.addQualification(actor, personId, input);
    expect((await qualificationService.listQualifications(actor, personId))[0]).toMatchObject({ id: added.id, educationLevelId: levelId, courseId, year: 2015, passFail: "PASS", specializationId: null });
    await expect(qualificationService.addQualification(actor, personId, { ...input, courseId: otherCourseId })).rejects.toMatchObject({ message: "Choose a course of the chosen education level." });
    const removed = await qualificationService.deactivateQualification(actor, personId, added.id, { expectedUpdatedAt: added.updatedAt });
    expect(await qualificationService.listQualifications(actor, personId)).toHaveLength(0);
    expect(removed.updatedAt).toMatch(TOKEN);
  });

  it("registrations: round trip, a duplicate for the person and council is a conflict, a past validity is stored as entered", async () => {
    const personId = await newPerson();
    const input = { registrationCouncilId: councilId, registrationNo: "KNC-555", validUntil: "2001-02-03", renewalChallanNo: "", renewalValidUntil: "" };
    const added = await qualificationService.addRegistration(actor, personId, input);
    expect((await qualificationService.listRegistrations(actor, personId))[0]).toMatchObject({ id: added.id, registrationNo: "KNC-555", validUntil: "2001-02-03", renewalValidUntil: null });
    await expect(qualificationService.addRegistration(actor, personId, input)).rejects.toMatchObject({ code: "CONFLICT", message: "This registration is already listed for this person." });
  });
});

describe("experience", () => {
  it("stores the derived total, recomputes it on a date change and keeps a 'present' row without one", async () => {
    const personId = await newPerson();
    const added = await experienceService.add(actor, personId, { institution: "City Hospital", isOwnHospital: false, designation: "Nurse", fromOn: "2020-01-01", toOn: "2021-07-01" });
    expect((await experienceService.list(actor, personId))[0]).toMatchObject({ institution: "City Hospital", fromOn: "2020-01-01", toOn: "2021-07-01", totalYears: 1.5, isOwnHospital: false });
    await experienceService.update(actor, personId, added.id, { institution: "City Hospital", isOwnHospital: true, designation: "Nurse", fromOn: "2020-01-01", toOn: "", expectedUpdatedAt: added.updatedAt });
    expect((await experienceService.list(actor, personId))[0]).toMatchObject({ toOn: null, totalYears: null, isOwnHospital: true });
  });

  it("the database also refuses an end before the start", async () => {
    const personId = await newPerson();
    await expect(db.execute("INSERT INTO person_experience (person_id, institution, from_on, to_on) VALUES (?, 'X', '2021-01-01', '2020-01-01')", [personId])).rejects.toBeTruthy();
    expect(await one("SELECT COUNT(*) AS n FROM person_experience WHERE person_id = ?", [personId])).toMatchObject({ n: 0 });
  });
});
