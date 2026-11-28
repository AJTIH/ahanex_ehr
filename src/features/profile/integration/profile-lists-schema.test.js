import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, unique } from "../../../../test-support/integration-db.js";

// The four list tables of migration 0049: the rules the database itself enforces.
let CAMPUS;
let levelId;
let courseId;
let councilId;

beforeAll(async () => {
  CAMPUS = await campusId();
  const [level] = await db.execute("INSERT INTO education_levels (campus_id, name) VALUES (?, ?)", [CAMPUS, unique("Level")]);
  levelId = Number(level.insertId);
  const [course] = await db.execute("INSERT INTO courses (campus_id, education_level_id, name) VALUES (?, ?, ?)", [CAMPUS, levelId, unique("Course")]);
  courseId = Number(course.insertId);
  const [council] = await db.execute("INSERT INTO registration_councils (campus_id, name) VALUES (?, ?)", [CAMPUS, unique("Council")]);
  councilId = Number(council.insertId);
});
afterAll(closePool);

async function newPerson() {
  const [result] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Person")]);
  return Number(result.insertId);
}

const relative = (personId, patch = {}) => ({ personId, relation: "Mother", name: "Lakshmi", mrd: unique("MRD").slice(0, 30), age: null, ...patch });
const insertRelative = (r) =>
  db.execute("INSERT INTO person_relatives (person_id, relation, name, mrd_number, approx_age) VALUES (?, ?, ?, ?, ?)", [r.personId, r.relation, r.name, r.mrd, r.age]);

describe("migration 0049: the tables exist", () => {
  it.each(["person_relatives", "person_qualifications", "person_registrations", "person_experience"])("%s is created", async (table) => {
    const [rows] = await db.execute("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?", [table]);
    expect(Number(rows[0].n)).toBe(1);
  });
});

describe("person_relatives", () => {
  it("refuses the same MRD number twice on one person, but allows it on another person", async () => {
    const a = await newPerson();
    const b = await newPerson();
    const row = relative(a);
    await insertRelative(row);
    await expect(insertRelative(row)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insertRelative({ ...row, personId: b })).resolves.toBeDefined();
  });

  it("accepts an approximate age of 0 and 120 and refuses 121", async () => {
    const p = await newPerson();
    await expect(insertRelative(relative(p, { age: 0 }))).resolves.toBeDefined();
    await expect(insertRelative(relative(p, { age: 120 }))).resolves.toBeDefined();
    await expect(insertRelative(relative(p, { age: 121 }))).rejects.toBeTruthy();
  });

  it("starts unverified and active", async () => {
    const p = await newPerson();
    const row = relative(p);
    await insertRelative(row);
    const [rows] = await db.execute("SELECT mrd_verified, is_active FROM person_relatives WHERE person_id = ?", [p]);
    expect([Number(rows[0].mrd_verified), Number(rows[0].is_active)]).toEqual([0, 1]);
  });

  it("refuses a person that does not exist", async () => {
    await expect(insertRelative(relative(999999999))).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
  });
});

describe("person_qualifications", () => {
  it("stores a level and course, and refuses an unknown master id", async () => {
    const p = await newPerson();
    await expect(db.execute("INSERT INTO person_qualifications (person_id, education_level_id, course_id) VALUES (?, ?, ?)", [p, levelId, courseId])).resolves.toBeDefined();
    await expect(db.execute("INSERT INTO person_qualifications (person_id, education_level_id, course_id) VALUES (?, ?, ?)", [p, levelId, 999999999])).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await expect(db.execute("INSERT INTO person_qualifications (person_id, education_level_id, course_id, board_id) VALUES (?, ?, ?, ?)", [p, levelId, courseId, 999999999])).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
  });
});

describe("person_registrations", () => {
  it("refuses the same council and registration number twice on one person", async () => {
    const p = await newPerson();
    const sql = "INSERT INTO person_registrations (person_id, registration_council_id, registration_no) VALUES (?, ?, ?)";
    await db.execute(sql, [p, councilId, "KNC-1"]);
    await expect(db.execute(sql, [p, councilId, "KNC-1"])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(db.execute(sql, [p, councilId, "KNC-2"])).resolves.toBeDefined();
  });

  it("refuses an unknown council", async () => {
    const p = await newPerson();
    await expect(db.execute("INSERT INTO person_registrations (person_id, registration_council_id, registration_no) VALUES (?, ?, ?)", [p, 999999999, "X"])).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
  });
});

describe("person_experience", () => {
  const sql = "INSERT INTO person_experience (person_id, institution, from_on, to_on) VALUES (?, ?, ?, ?)";
  it("refuses a start date after the end date; equal, open-ended and undated rows are fine", async () => {
    const p = await newPerson();
    await expect(db.execute(sql, [p, "A", "2021-07-01", "2020-01-01"])).rejects.toBeTruthy();
    await expect(db.execute(sql, [p, "B", "2020-01-01", "2020-01-01"])).resolves.toBeDefined();
    await expect(db.execute(sql, [p, "C", "2020-01-01", null])).resolves.toBeDefined();
    await expect(db.execute(sql, [p, "D", null, null])).resolves.toBeDefined();
  });
});
