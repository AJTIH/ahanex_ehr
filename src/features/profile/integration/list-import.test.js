import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { SECTIONS, balanced, loadLists } from "../../../../scripts/hr-import/list-load-core.mjs";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
let nextEmId = 910_000_000 + (process.pid % 1000) * 1000;
const base = 700_000_000 + (process.pid % 100_000) * 10;
const M = { level: base + 1, course: base + 2, councilKnown: base + 3, mergedLevel: base + 4 };
let ids; // CHAMS ids of the fixture masters

async function ensure(table, where, values) {
  const found = await one(`SELECT id FROM ${table} WHERE ${where.sql}`, where.params);
  if (found) return Number(found.id);
  const names = Object.keys(values);
  const [r] = await db.execute(`INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`, Object.values(values));
  return Number(r.insertId);
}

beforeAll(async () => {
  CAMPUS = await campusId();
  const level = await ensure("education_levels", { sql: "campus_id = ? AND legacy_id = ?", params: [CAMPUS, M.level] }, { campus_id: CAMPUS, name: unique("Level"), legacy_id: M.level });
  const course = await ensure("courses", { sql: "legacy_id = ?", params: [M.course] }, { campus_id: CAMPUS, education_level_id: level, name: unique("Course"), legacy_id: M.course });
  const council = await ensure("registration_councils", { sql: "legacy_id = ?", params: [M.councilKnown] }, { campus_id: CAMPUS, name: unique("Council"), legacy_id: M.councilKnown });
  const tenth = await ensure("education_levels", { sql: "campus_id = ? AND name = '10th'", params: [CAMPUS] }, { campus_id: CAMPUS, name: "10th" });
  const sslc = await ensure("courses", { sql: "education_level_id = ? AND name = 'SSLC (10th Standard)'", params: [tenth] }, { campus_id: CAMPUS, education_level_id: tenth, name: "SSLC (10th Standard)" });
  const other = await ensure("registration_councils", { sql: "campus_id = ? AND name = 'Other'", params: [CAMPUS] }, { campus_id: CAMPUS, name: "Other" });
  const tenthLegacy = base + 5;
  await db.execute("UPDATE education_levels SET legacy_id = ? WHERE id = ? AND legacy_id IS NULL", [tenthLegacy, tenth]);
  const tenthRow = await one("SELECT legacy_id FROM education_levels WHERE id = ?", [tenth]);
  ids = { level, course, council, tenth, tenthLegacy: Number(tenthRow.legacy_id), sslc, other };
});
afterAll(closePool);

async function newPerson() {
  const [p] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Listed")]);
  const emId = (nextEmId += 1);
  await db.execute("INSERT INTO employments (campus_id, person_id, emp_id, started_on) VALUES (?, ?, ?, '2020-01-01')", [CAMPUS, Number(p.insertId), emId]);
  return { personId: Number(p.insertId), emId };
}

const entry = (emId, patch = {}) => ({
  emId,
  qualifications: [{ educationLegacyId: M.level, courseLegacyId: M.course, specializationLegacyId: null, boardLegacyId: null, universityLegacyId: null, year: 2015, mark: "A", passFail: "PASS" }],
  registrations: [{ councilLegacyId: M.councilKnown, registrationNo: unique("REG"), validUntil: "2030-01-01", renewalChallanNo: null, renewalValidUntil: null }],
  experience: [{ institution: "City Hospital", isOwnHospital: false, designation: "Nurse", fromOn: "2015-01-01", toOn: "2018-01-01" }],
  relatives: [{ relation: "Spouse", name: "A Relative", sex: "FEMALE", approxAge: 30, mobile: null, address: null, mrdNumber: unique("MRD") }],
  issues: [],
  ...patch,
});

async function run(entries, options = {}) {
  const conn = await db.getConnection();
  try {
    await conn.query("SET time_zone = '+00:00'");
    return await loadLists(conn, entries, { apply: true, campusId: CAMPUS, ...options });
  } finally {
    conn.release();
  }
}
const countOf = async (table, personId) => Number((await one(`SELECT COUNT(*) n FROM ${table} WHERE person_id = ?`, [personId])).n);

describe("loadLists", () => {
  it("a first run loads every section for a person with an employment Emp ID", async () => {
    const { personId, emId } = await newPerson();
    const { counts } = await run([entry(emId)]);
    for (const section of SECTIONS) expect(counts[section]).toMatchObject({ total: 1, loaded: 1, rows: 1 });
    expect(await countOf("person_qualifications", personId)).toBe(1);
    const reg = await one("SELECT * FROM person_registrations WHERE person_id = ?", [personId]);
    expect(reg).toMatchObject({ registration_council_id: ids.council, is_active: 1, created_by: null, updated_by: null });
    expect(Number((await one("SELECT total_years FROM person_experience WHERE person_id = ?", [personId])).total_years)).toBe(3);
    expect(await one("SELECT mrd_verified FROM person_relatives WHERE person_id = ?", [personId])).toMatchObject({ mrd_verified: 0 });
  });

  it("a second run adds nothing: every section reports has_rows", async () => {
    const { personId, emId } = await newPerson();
    await run([entry(emId)]);
    const { counts, report } = await run([entry(emId)]);
    for (const section of SECTIONS) expect(counts[section]).toMatchObject({ loaded: 0, skipped: 1 });
    expect(report.every((r) => r.reason === "has_rows")).toBe(true);
    expect(await countOf("person_relatives", personId)).toBe(1);
  });

  it("a person with an app-typed relative is has_rows for relatives only", async () => {
    const { personId, emId } = await newPerson();
    await db.execute("INSERT INTO person_relatives (person_id, relation, name, mrd_number, updated_by) VALUES (?, 'Mother', 'Typed', ?, NULL)", [personId, unique("MRD")]);
    const { counts } = await run([entry(emId)]);
    expect(counts.relatives).toMatchObject({ skipped: 1, loaded: 0 });
    expect(counts.qualifications.loaded).toBe(1);
    expect(await countOf("person_relatives", personId)).toBe(1);
  });

  it("an Emp ID with no person is skipped without an error", async () => {
    const { counts, report } = await run([entry(nextEmId + 7000)]);
    expect(counts.qualifications).toMatchObject({ total: 1, skipped: 1 });
    expect(report[0]).toMatchObject({ result: "skipped", reason: "no_person" });
  });

  it("one person's failing section is rejected and rolled back while the next person still loads", async () => {
    const bad = await newPerson();
    const good = await newPerson();
    const tooLong = entry(bad.emId, { relatives: [{ relation: "Spouse", name: "x".repeat(200), sex: null, approxAge: null, mobile: null, address: null, mrdNumber: unique("MRD") }] });
    const { counts } = await run([tooLong, entry(good.emId)], { sections: ["relatives"] });
    expect(counts.relatives).toMatchObject({ total: 2, loaded: 1, rejected: 1 });
    expect(await countOf("person_relatives", bad.personId)).toBe(0);
    expect(await countOf("person_relatives", good.personId)).toBe(1);
    expect(balanced(counts)).toBe(true);
  });

  it("a dry run writes nothing and reports would load", async () => {
    const { personId, emId } = await newPerson();
    const { counts, report } = await run([entry(emId)], { apply: false });
    expect(counts.qualifications.loaded).toBe(1);
    expect(report[0].result).toBe("would load");
    expect(await countOf("person_qualifications", personId)).toBe(0);
  });

  it("a course-less 10th row takes SSLC; a course-less row of another level is dropped and the other rows still load", async () => {
    const { personId, emId } = await newPerson();
    const tenth = { educationLegacyId: ids.tenthLegacy, courseLegacyId: null, specializationLegacyId: null, boardLegacyId: null, universityLegacyId: null, year: 2000, mark: null, passFail: null };
    const other = { ...tenth, educationLegacyId: M.level };
    const { counts } = await run([entry(emId, { qualifications: [tenth, other] })], { sections: ["qualifications"] });
    expect(counts.qualifications).toMatchObject({ loaded: 1, rows: 1 });
    expect((await one("SELECT course_id FROM person_qualifications WHERE person_id = ?", [personId])).course_id).toBe(ids.sslc);
  });

  it("a registration with no known council is loaded under Other", async () => {
    const { personId, emId } = await newPerson();
    await run([entry(emId, { registrations: [{ councilLegacyId: null, registrationNo: unique("REG"), validUntil: null, renewalChallanNo: null, renewalValidUntil: null }] })], { sections: ["registrations"] });
    expect((await one("SELECT registration_council_id FROM person_registrations WHERE person_id = ?", [personId])).registration_council_id).toBe(ids.other);
  });

  it("the audit rows hold counts and no institution, MRD or registration number", async () => {
    const { emId } = await newPerson();
    const e = entry(emId);
    await run([e]);
    const rows = (await db.query("SELECT summary, new_values FROM audit_events WHERE event_type = 'IMPORT' AND entity_type LIKE 'person\\_%' ORDER BY id DESC LIMIT 4"))[0];
    const text = rows.map((r) => `${r.summary} ${JSON.stringify(r.new_values)}`).join(" ");
    for (const secret of ["City Hospital", e.relatives[0].mrdNumber, e.registrations[0].registrationNo, "A Relative"]) expect(text).not.toContain(secret);
  });

  it("restricting the sections loads only the named ones", async () => {
    const { personId, emId } = await newPerson();
    await run([entry(emId)], { sections: ["experience"] });
    expect(await countOf("person_experience", personId)).toBe(1);
    expect(await countOf("person_qualifications", personId)).toBe(0);
  });

  it("aliases fold a merged education level id into the row it was merged into", async () => {
    const { personId, emId } = await newPerson();
    const folded = { educationLegacyId: M.mergedLevel, courseLegacyId: M.course, specializationLegacyId: null, boardLegacyId: null, universityLegacyId: null, year: null, mark: null, passFail: null };
    await run([entry(emId, { qualifications: [folded] })], { sections: ["qualifications"], aliases: { education_levels: new Map([[M.mergedLevel, M.level]]) } });
    expect((await one("SELECT education_level_id FROM person_qualifications WHERE person_id = ?", [personId])).education_level_id).toBe(ids.level);
  });
});
