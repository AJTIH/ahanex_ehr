import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

const { readEmployeeMonth, readTeamSummaries, resolveMonth } = await import("@/features/attendance/services/attendanceMonthReader");
const { clockOn } = await import("@/features/attendance/rules/day-status");

// Leave on the attendance sheets, against a real MySQL (migrations 0074-0076, 0080, 0081): an employee with a published roster for March 2027 and applications
// written straight to the tables. An approved leave day reads as the leave type's code, a waiting one stays A with a note, half a day with one punch reads the
// half-day code with no deduction, an old absent day reads UA, and a cancelled leave reads as an absence again.
let CAMPUS;
let ORG;
let DEPARTMENT;
let SHIFT;
let LEAVE_TYPE;
let TERMINAL;
let person; // { term, employmentId }
let colleague;
let sequence = 6_000_000_000 + Math.floor(Math.random() * 1_000_000);
let sourceId = 8_000_000 + Math.floor(Math.random() * 100_000);
const NOW = clockOn("2027-03-20", "12:00");
const header = (p) => ({ employmentId: p.employmentId, organizationId: ORG, startedOn: "2026-01-05", endedOn: null });
const month = () => resolveMonth("2027-03", NOW).bounds;
const rowOf = async (p, date) => (await readEmployeeMonth({ campusId: CAMPUS, header: header(p), bounds: month(), nowMs: NOW })).rows.find((r) => r.date === date);

async function newPerson(label) {
  const [p] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique(label)]);
  const term = await createTestEmployee({ campusId: CAMPUS, personId: p.insertId, organizationId: ORG, termStart: "2026-01-05" });
  const employmentId = Number((await one("SELECT employment_id FROM employees WHERE id = ?", [term])).employment_id);
  const designation = Number((await db.execute("INSERT INTO designations (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("LA").slice(0, 28), unique("Leave attendance designation")]))[0].insertId);
  await db.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, '2026-01-05')", [term, ORG, DEPARTMENT, designation]);
  return { term, employmentId };
}

// An application with its day rows: days = [[date, kind, days]]; returns the application id.
async function application(p, status, days) {
  sequence += 1;
  const id = Number((await db.execute(
    `INSERT INTO leave_applications (campus_id, application_no, application_year, employment_id, employee_id, organization_id, leave_type_id, from_date, to_date, leave_days, reason, status, applied_by)
     VALUES (?, ?, 2027, ?, ?, ?, ?, '2027-03-01', '2027-03-31', 1.0, 'Leave on attendance test', ?, (SELECT id FROM users ORDER BY id LIMIT 1))`,
    [CAMPUS, sequence, p.employmentId, p.term, ORG, LEAVE_TYPE, status],
  ))[0].insertId);
  for (const [date, kind, amount] of days) {
    await db.execute("INSERT INTO leave_application_days (application_id, employment_id, leave_date, day_kind, leave_type_id, days, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)", [id, p.employmentId, date, kind, LEAVE_TYPE, amount]);
  }
  return id;
}
const rosterDay = (p, periodId, date) =>
  db.execute("INSERT INTO roster_entries (campus_id, period_id, employment_id, employee_id, department_id, organization_id, roster_date, slot_no, shift_id) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)", [CAMPUS, periodId, p.employmentId, p.term, DEPARTMENT, ORG, date, SHIFT]);
const punch = (p, at) =>
  db.execute("INSERT INTO attendance_punches (campus_id, source_id, source_code, employment_id, punched_at, match_status, terminal_sn) VALUES (?, ?, 'X', ?, ?, 'MATCHED', ?)", [CAMPUS, ++sourceId, p.employmentId, at, TERMINAL]);

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  DEPARTMENT = Number((await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("LA").slice(0, 28), unique("Leave attendance dept")]))[0].insertId);
  SHIFT = Number((await db.execute("INSERT INTO shifts (campus_id, code, name, kind, start_time, end_time) VALUES (?, ?, ?, 'WORK', '09:00', '17:00')", [CAMPUS, unique("LS").slice(0, 18), unique("Leave attendance shift")]))[0].insertId);
  LEAVE_TYPE = Number((await db.execute("INSERT INTO leave_types (campus_id, code, name, gender_restriction, doctors_only, is_active, year_basis, attendance_code, half_day_code, half_day_no_punch_code) VALUES (?, ?, ?, 'ANY', 0, 1, 'COMMON_DATE', 'XCL', 'XHCL', 'XHDCL')", [CAMPUS, unique("X").slice(-10), unique("Sheet casual")]))[0].insertId);
  TERMINAL = unique("SNLA").slice(0, 40);
  await db.execute("INSERT INTO attendance_terminals (campus_id, terminal_sn, alias, area, counts_for_attendance) VALUES (?, ?, 'Main gate', NULL, 1)", [CAMPUS, TERMINAL]);
  person = await newPerson("Leave sheet person");
  colleague = await newPerson("Leave sheet colleague");
  const [period] = await db.execute("INSERT INTO roster_periods (campus_id, department_id, period_month, status) VALUES (?, ?, '2027-03-01', 'PUBLISHED')", [CAMPUS, DEPARTMENT]);
  const periodId = Number(period.insertId);
  for (const date of ["2027-03-03", "2027-03-04", "2027-03-05", "2027-03-08", "2027-03-09"]) await rosterDay(person, periodId, date);
  await rosterDay(colleague, periodId, "2027-03-03");
  await punch(person, "2027-03-05 05:00:00.000"); // 10:30 India time: the only punch of the half-day-leave day
  await application(person, "APPROVED", [["2027-03-03", "LEAVE", 1]]);
  await application(person, "PENDING", [["2027-03-04", "LEAVE", 1]]);
  await application(person, "APPROVED", [["2027-03-05", "HALF_LEAVE", 0.5]]);
});
afterAll(closePool);

describe("leave on the attendance sheets on MySQL", () => {
  it("an approved leave day reads as the leave type's code and counts in the Leave figure", async () => {
    expect(await rowOf(person, "2027-03-03")).toMatchObject({ status: "ON_LEAVE", statusCode: "XCL", leave: { code: "XCL", tenths: 10 }, codeLabel: expect.any(String) });
    const { summary } = await readEmployeeMonth({ campusId: CAMPUS, header: header(person), bounds: month(), nowMs: NOW });
    expect(summary).toMatchObject({ leaveTenths: 15, leaveDays: "1.5" }); // one full day and half a day
  });

  it("a waiting application leaves the day as A with a note", async () => {
    expect(await rowOf(person, "2027-03-04")).toMatchObject({ status: "ABSENT", statusCode: "A", waitingLeave: true, unauthorised: false });
  });

  it("half a day of leave with one punch reads the half-day code with no deduction", async () => {
    expect(await rowOf(person, "2027-03-05")).toMatchObject({ status: "HALF_LEAVE", statusCode: "XHCL", deductionDays: 0 });
  });

  it("an old absent day with no leave and nothing waiting reads UA", async () => {
    expect(await rowOf(person, "2027-03-08")).toMatchObject({ status: "ABSENT", statusCode: "UA", unauthorised: true });
  });

  it("a cancelled leave reads as an absence again at once", async () => {
    const id = await application(person, "APPROVED", [["2027-03-09", "LEAVE", 1]]);
    expect(await rowOf(person, "2027-03-09")).toMatchObject({ status: "ON_LEAVE", statusCode: "XCL" });
    await db.execute("UPDATE leave_applications SET status = 'CANCELLED' WHERE id = ?", [id]);
    await db.execute("UPDATE leave_application_days SET is_active = 0 WHERE application_id = ?", [id]);
    expect(await rowOf(person, "2027-03-09")).toMatchObject({ status: "ABSENT", statusCode: "UA" });
  });

  it("a team page gives each person only their own leave", async () => {
    const result = await readTeamSummaries({ campusId: CAMPUS, people: [header(person), header(colleague)], bounds: month(), nowMs: NOW });
    expect(result.get(person.employmentId)).toMatchObject({ leaveTenths: 15 });
    expect(result.get(colleague.employmentId)).toMatchObject({ leaveTenths: 0, absent: 1, unauthorised: 1 });
  });
});
