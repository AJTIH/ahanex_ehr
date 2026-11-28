import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";
import { nextEmployeeNo } from "../../../../test-support/employees.js";

const { leaveDayReadService } = await import("@/features/leave-application/services/leaveDayReadService");

// The leave days the attendance sheets read, against a real MySQL (migrations 0080 and 0081). Applications and their day rows are written straight to the tables,
// so the read is tested on its own: approved and waiting applications are returned, rejected / withdrawn / cancelled ones are not, a day counted as annual leave
// carries the annual type, a page of two people comes back from one call, and a holiday / weekly-off row of an application is not a leave day.
let CAMPUS;
let ORG;
let CATEGORY;
let USER;
let CL;
let AL;
let first;
let second;

async function newEmployment() {
  const personId = Number((await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Leave day person")]))[0].insertId);
  const employmentId = Number((await db.execute("INSERT INTO employments (campus_id, person_id, emp_id, started_on) VALUES (?, ?, ?, '2025-01-01')", [CAMPUS, personId, nextEmployeeNo() + 10_000_000_000]))[0].insertId);
  const employeeId = Number((await db.execute("INSERT INTO employees (campus_id, person_id, employment_id, employment_category_id, organization_id, employee_no, term_start, status) VALUES (?, ?, ?, ?, ?, ?, '2025-01-01', 'ACTIVE')", [CAMPUS, personId, employmentId, CATEGORY, ORG, nextEmployeeNo()]))[0].insertId);
  return { employmentId, employeeId };
}

let sequence = 5_000_000_000 + Math.floor(Math.random() * 1_000_000);
// An application with day rows: days = [[date, kind, typeId, days]] (an inactive row when the application is not live).
async function application(person, status, days, { year = 2027 } = {}) {
  const live = status === "APPROVED" || status === "PENDING";
  sequence += 1;
  const id = Number((await db.execute(
    `INSERT INTO leave_applications (campus_id, application_no, application_year, employment_id, employee_id, organization_id, leave_type_id, from_date, to_date, leave_days, reason, status, applied_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, '2027-03-01', '2027-03-31', 1.0, 'Leave day read test', ?, ?)`,
    [CAMPUS, sequence, year, person.employmentId, person.employeeId, ORG, CL, status, USER],
  ))[0].insertId);
  for (const [date, kind, typeId, amount] of days) {
    const isLeave = kind === "LEAVE" || kind === "HALF_LEAVE";
    await db.execute("INSERT INTO leave_application_days (application_id, employment_id, leave_date, day_kind, leave_type_id, days, is_active) VALUES (?, ?, ?, ?, ?, ?, ?)", [id, person.employmentId, date, kind, typeId, amount, live && isLeave ? 1 : 0]);
  }
  return id;
}

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  CATEGORY = Number((await one("SELECT id FROM employment_categories WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  USER = Number((await db.execute("INSERT INTO users (username, display_name, password_hash, status) VALUES (?, 'Leave day', 'x', 'ACTIVE')", [unique("it_leave_day").toLowerCase()]))[0].insertId);
  const type = async (code, name, attendance, half, noPunch) =>
    Number((await db.execute("INSERT INTO leave_types (campus_id, code, name, gender_restriction, doctors_only, is_active, year_basis, attendance_code, half_day_code, half_day_no_punch_code) VALUES (?, ?, ?, 'ANY', 0, 1, 'COMMON_DATE', ?, ?, ?)", [CAMPUS, code, name, attendance, half, noPunch]))[0].insertId);
  CL = await type(unique("C").slice(-10), unique("Read casual"), "RCL", "RHCL", "RHDCL");
  AL = await type(unique("A").slice(-10), unique("Read annual"), null, null, null); // no sheet codes: the read still returns the type
  first = await newEmployment();
  second = await newEmployment();
});
afterAll(closePool);

describe("leaveDayReadService on MySQL", () => {
  it("returns the days of an approved application with the type's sheet codes, and of a waiting one with status PENDING", async () => {
    await application(first, "APPROVED", [["2027-03-03", "LEAVE", CL, 1], ["2027-03-04", "HALF_LEAVE", CL, 0.5]]);
    await application(first, "PENDING", [["2027-03-10", "LEAVE", CL, 1]]);
    const days = (await leaveDayReadService.listForMany([first.employmentId], "2027-03-01", "2027-03-31")).get(first.employmentId);
    expect(days.map((d) => [d.date, d.tenths, d.status])).toEqual([["2027-03-03", 10, "APPROVED"], ["2027-03-04", 5, "APPROVED"], ["2027-03-10", 10, "PENDING"]]);
    expect(days[0]).toMatchObject({ attendanceCode: "RCL", halfDayCode: "RHCL", halfDayNoPunchCode: "RHDCL" });
  });

  it("does not return the days of a rejected, withdrawn, cancelled or returned application", async () => {
    const who = await newEmployment();
    for (const [status, date] of [["REJECTED", "2027-03-05"], ["WITHDRAWN", "2027-03-06"], ["CANCELLED", "2027-03-07"], ["RETURNED", "2027-03-08"]]) await application(who, status, [[date, "LEAVE", CL, 1]]);
    expect((await leaveDayReadService.listForMany([who.employmentId], "2027-03-01", "2027-03-31")).size).toBe(0);
  });

  it("a day counted as annual leave carries the annual type; a type with no sheet codes comes back with null codes", async () => {
    const who = await newEmployment();
    await application(who, "APPROVED", [["2027-03-15", "LEAVE", AL, 1], ["2027-03-16", "LEAVE", CL, 1]]);
    const days = (await leaveDayReadService.listForMany([who.employmentId], "2027-03-01", "2027-03-31")).get(who.employmentId);
    expect(days[0]).toMatchObject({ date: "2027-03-15", attendanceCode: null, halfDayCode: null, halfDayNoPunchCode: null });
    expect(days[0].typeCode).not.toBe(days[1].typeCode);
  });

  it("a page of two people comes back from one call, each with only their own days, and a holiday or weekly-off row is not a leave day", async () => {
    await application(second, "APPROVED", [["2027-03-20", "LEAVE", CL, 1], ["2027-03-21", "WEEKLY_OFF", null, 0], ["2027-03-22", "HOLIDAY", null, 0]]);
    const map = await leaveDayReadService.listForMany([first.employmentId, second.employmentId], "2027-03-01", "2027-03-31");
    expect(map.get(second.employmentId).map((d) => d.date)).toEqual(["2027-03-20"]);
    expect(map.get(first.employmentId).every((d) => d.date !== "2027-03-20")).toBe(true);
  });

  it("only returns days inside the range", async () => {
    const map = await leaveDayReadService.listForMany([first.employmentId], "2027-03-04", "2027-03-09");
    expect(map.get(first.employmentId).map((d) => d.date)).toEqual(["2027-03-04"]);
  });
});
