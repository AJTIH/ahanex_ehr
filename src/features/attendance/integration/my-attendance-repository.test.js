import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as repo from "@/features/attendance/repositories/myAttendanceRepository";
import * as rosterRepo from "@/features/roster/repositories/rosterRepository";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

// Real MySQL (chams_test). The reads behind My attendance: only a PUBLISHED roster, only matched punches from devices that count.
let CAMPUS;
let ORG;
let DESIGNATION;
let DEPT_A;
let DEPT_B;
let SHIFT;
let EMP; // employment, assigned to A the whole month
let TERM;
let MOVER; // employment moved from A to B on 2027-03-16
let MOVER_TERM;
let PERIOD_PUBLISHED;
let PERIOD_DRAFT;
let TERMINAL_ON;
let TERMINAL_OFF;
let sourceId = 9_000_000 + Math.floor(Math.random() * 100_000);

async function employee(name) {
  const [p] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, name]);
  const term = await createTestEmployee({ campusId: CAMPUS, personId: p.insertId, organizationId: ORG, termStart: "2026-01-05" });
  const employmentId = Number((await one("SELECT employment_id FROM employees WHERE id = ?", [term])).employment_id);
  return { term, employmentId };
}
const assign = (term, department, from, to = null) =>
  db.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from, effective_to) VALUES (?, ?, ?, ?, ?, ?)", [term, ORG, department, DESIGNATION, from, to]);
const period = async (department, status) => {
  const [r] = await db.execute("INSERT INTO roster_periods (campus_id, department_id, period_month, status) VALUES (?, ?, '2027-03-01', ?)", [CAMPUS, department, status]);
  return Number(r.insertId);
};
const entry = (periodId, employmentId, term, department, date) =>
  db.execute("INSERT INTO roster_entries (campus_id, period_id, employment_id, employee_id, department_id, organization_id, roster_date, slot_no, shift_id) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)", [CAMPUS, periodId, employmentId, term, department, ORG, date, SHIFT]);
const punch = (employmentId, at, { match = "MATCHED", terminal = null } = {}) =>
  db.execute("INSERT INTO attendance_punches (campus_id, source_id, source_code, employment_id, punched_at, match_status, terminal_sn) VALUES (?, ?, 'X', ?, ?, ?, ?)", [CAMPUS, ++sourceId, employmentId, at, match, terminal]);

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  const [des] = await db.execute("INSERT INTO designations (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("MA").slice(0, 28), unique("My attendance designation")]);
  DESIGNATION = Number(des.insertId);
  const dept = async (name) => Number((await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("MD").slice(0, 28), unique(name)]))[0].insertId);
  DEPT_A = await dept("My attendance A");
  DEPT_B = await dept("My attendance B");
  const [s] = await db.execute("INSERT INTO shifts (campus_id, code, name, kind, start_time, end_time) VALUES (?, ?, ?, 'WORK', '09:00', '17:00')", [CAMPUS, unique("MS").slice(0, 18), unique("My attendance shift")]);
  SHIFT = Number(s.insertId);
  const emp = await employee(unique("Self"));
  const mover = await employee(unique("Mover"));
  EMP = emp.employmentId;
  TERM = emp.term;
  MOVER = mover.employmentId;
  MOVER_TERM = mover.term;
  await assign(TERM, DEPT_A, "2027-03-01");
  await assign(MOVER_TERM, DEPT_A, "2027-03-01", "2027-03-15");
  await assign(MOVER_TERM, DEPT_B, "2027-03-16");
  PERIOD_PUBLISHED = await period(DEPT_A, "PUBLISHED");
  PERIOD_DRAFT = await period(DEPT_B, "DRAFT");
  await entry(PERIOD_PUBLISHED, EMP, TERM, DEPT_A, "2027-03-03");
  await entry(PERIOD_PUBLISHED, MOVER, MOVER_TERM, DEPT_A, "2027-03-10"); // written while in A: still valid
  await entry(PERIOD_PUBLISHED, MOVER, MOVER_TERM, DEPT_A, "2027-03-20"); // stale: the mover is in B on the 20th
  await entry(PERIOD_DRAFT, MOVER, MOVER_TERM, DEPT_B, "2027-03-21"); // a draft is never read
  TERMINAL_ON = unique("SNON").slice(0, 40);
  TERMINAL_OFF = unique("SNOFF").slice(0, 40);
  await db.execute("INSERT INTO attendance_terminals (campus_id, terminal_sn, alias, area, counts_for_attendance) VALUES (?, ?, 'Main gate', 'Ground floor', 1), (?, ?, 'Canteen', NULL, 0)", [CAMPUS, TERMINAL_ON, CAMPUS, TERMINAL_OFF]);
  await punch(EMP, "2027-03-03 03:30:00.000", { terminal: TERMINAL_ON });
  await punch(EMP, "2027-03-03 04:00:00.000", { terminal: TERMINAL_OFF });
  await punch(EMP, "2027-03-03 04:05:00.000", { match: "BAD_TIME", terminal: TERMINAL_ON });
  await punch(EMP, "2027-03-03 04:10:00.000", { match: "UNMATCHED", terminal: TERMINAL_ON });
  await punch(EMP, "2027-03-03 05:00:00.000", { terminal: null });
  await punch(EMP, "2027-03-03 05:30:00.000", { terminal: unique("UNKNOWN").slice(0, 40) });
  await punch(MOVER, "2027-03-03 03:30:00.000", { terminal: TERMINAL_ON });
});
afterAll(closePool);

describe("roster read - published days only", () => {
  it("returns the published entry with its shift, and never a draft one", async () => {
    const own = await rosterRepo.listPublishedDays(EMP, "2027-03-01", "2027-03-31");
    expect(own).toEqual([expect.objectContaining({ date: "2027-03-03", slotNo: 1, kind: "WORK", startTime: "09:00", endTime: "17:00", crossesMidnight: false })]);
    const mover = await rosterRepo.listPublishedDays(MOVER, "2027-03-01", "2027-03-31");
    expect(mover.map((d) => d.date)).not.toContain("2027-03-21");
  });

  it("an entry left behind by a transfer reads as no roster, one written while the person was in the department still reads", async () => {
    const mover = await rosterRepo.listPublishedDays(MOVER, "2027-03-01", "2027-03-31");
    expect(mover.map((d) => d.date)).toEqual(["2027-03-10"]);
  });

  it("stays inside the range and never returns another employment's days", async () => {
    expect(await rosterRepo.listPublishedDays(EMP, "2027-03-04", "2027-03-31")).toEqual([]);
    const all = await rosterRepo.listPublishedDays(EMP, "2027-03-01", "2027-03-31");
    expect(all.every((d) => d.date === "2027-03-03")).toBe(true);
  });
});

describe("my attendance repository - header", () => {
  it("reads the Emp No, the name and the organization of the employment, and no internal Emp ID", async () => {
    const header = await repo.getEmploymentHeader(EMP);
    expect(Object.keys(header).sort()).toEqual(["campusId", "empNo", "employmentId", "endedOn", "fullName", "organizationId", "startedOn"]);
    expect(header).toMatchObject({ employmentId: EMP, organizationId: ORG, campusId: CAMPUS });
    expect(header.empNo).toBeTruthy();
  });

  it("returns null for an employment that does not exist", async () => {
    expect(await repo.getEmploymentHeader(999_999_999)).toBeNull();
  });
});

describe("my attendance repository - punches", () => {
  it("keeps matched punches from devices that count and from unknown devices, and drops a bad clock, an unmatched code and a device that does not count", async () => {
    const list = await repo.listPunches(EMP, "2027-03-02 00:00:00.000", "2027-03-05 00:00:00.000");
    expect(list.map((p) => new Date(p.punchedAtMs).toISOString())).toEqual(["2027-03-03T03:30:00.000Z", "2027-03-03T05:00:00.000Z", "2027-03-03T05:30:00.000Z"]);
  });

  it("carries the device alias and area for the tooltip", async () => {
    const [first] = await repo.listPunches(EMP, "2027-03-02 00:00:00.000", "2027-03-05 00:00:00.000");
    expect(first).toMatchObject({ deviceAlias: "Main gate", deviceArea: "Ground floor" });
  });

  it("is limited to the one employment and the range", async () => {
    expect(await repo.listPunches(EMP, "2027-03-04 00:00:00.000", "2027-03-05 00:00:00.000")).toEqual([]);
    const mover = await repo.listPunches(MOVER, "2027-03-02 00:00:00.000", "2027-03-05 00:00:00.000");
    expect(mover).toHaveLength(1);
  });
});
