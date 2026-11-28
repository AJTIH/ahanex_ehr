import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { actorFor } from "../../../../test-support/integration-actor.js";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

const { clockOn } = await import("@/features/attendance/rules/day-status");
const { leaveCalendarService } = await import("@/features/leave-application/services/leaveCalendarService");

// The department leave calendar against a real MySQL (migrations 0074-0076, 0080, 0081): three people of one department and one person of another, leave that runs
// across a month end, leave waiting for approval, a cancelled leave, a weekly off of the published roster. "Now" is 20 March 2027, so April 2027 is a month ahead.
let CAMPUS;
let ORG;
let D1;
let D2;
let OFF_SHIFT;
let TYPE;
let TYPE_NAME;
let A; // approved leave 30 March to 1 April, a weekly off on 7 March
let B; // leave waiting for approval on 5 March, half a day
let C; // a leave on 6 March that was cancelled
let X; // another department: approved leave on 30 March
let head; // actor heading D1
const NOW = clockOn("2027-03-20", "12:00");
let sequence = 7_500_000_000 + Math.floor(Math.random() * 1_000_000);

const dept = async (name) => Number((await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("LC").slice(0, 28), unique(name)]))[0].insertId);
async function newPerson(label, department) {
  const [p] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique(label)]);
  const term = await createTestEmployee({ campusId: CAMPUS, personId: p.insertId, organizationId: ORG, termStart: "2026-01-05" });
  const employmentId = Number((await one("SELECT employment_id FROM employees WHERE id = ?", [term])).employment_id);
  const designation = Number((await db.execute("INSERT INTO designations (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("LC").slice(0, 28), unique("Calendar designation")]))[0].insertId);
  await db.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, '2026-01-05')", [term, ORG, department, designation]);
  const empNo = Number((await one("SELECT employee_no FROM employees WHERE id = ?", [term])).employee_no);
  return { term, employmentId, empNo, department };
}
// An application with its day rows: days = [[date, kind, days]].
async function application(p, status, days, { active = 1 } = {}) {
  sequence += 1;
  const dates = days.map(([date]) => date).sort();
  const id = Number((await db.execute(
    `INSERT INTO leave_applications (campus_id, application_no, application_year, employment_id, employee_id, organization_id, department_id, leave_type_id, from_date, to_date, leave_days, reason, status, applied_by)
     VALUES (?, ?, 2027, ?, ?, ?, ?, ?, ?, ?, ?, 'Chest pain, calendar test', ?, (SELECT id FROM users ORDER BY id LIMIT 1))`,
    [CAMPUS, sequence, p.employmentId, p.term, ORG, p.department, TYPE, dates[0], dates.at(-1), days.reduce((sum, [, , n]) => sum + n, 0), status],
  ))[0].insertId);
  for (const [date, kind, amount] of days) {
    await db.execute("INSERT INTO leave_application_days (application_id, employment_id, leave_date, day_kind, leave_type_id, days, is_active) VALUES (?, ?, ?, ?, ?, ?, ?)", [id, p.employmentId, date, kind, TYPE, amount, active]);
  }
}
const get = (actor, query = {}, monthText = "2027-03") => leaveCalendarService.getCalendar(actor, { q: "Calendar", ...query }, monthText, { nowMs: NOW });
const cellsOf = (result, p) => result.people.find((person) => person.employmentId === p.employmentId).cells;

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  D1 = await dept("Calendar dept one");
  D2 = await dept("Calendar dept two");
  OFF_SHIFT = Number((await db.execute("INSERT INTO shifts (campus_id, code, name, kind) VALUES (?, ?, ?, 'WEEKLY_OFF')", [CAMPUS, unique("LO").slice(0, 18), unique("Calendar weekly off")]))[0].insertId);
  TYPE_NAME = unique("Calendar sick type");
  TYPE = Number((await db.execute("INSERT INTO leave_types (campus_id, code, name, gender_restriction, doctors_only, is_active, year_basis, attendance_code) VALUES (?, ?, ?, 'ANY', 0, 1, 'COMMON_DATE', 'XCAL')", [CAMPUS, unique("L").slice(-10), TYPE_NAME]))[0].insertId);
  A = await newPerson("Calendar one", D1);
  B = await newPerson("Calendar two", D1);
  C = await newPerson("Calendar three", D1);
  X = await newPerson("Calendar other", D2);
  const [period] = await db.execute("INSERT INTO roster_periods (campus_id, department_id, period_month, status) VALUES (?, ?, '2027-03-01', 'PUBLISHED')", [CAMPUS, D1]);
  await db.execute("INSERT INTO roster_entries (campus_id, period_id, employment_id, employee_id, department_id, organization_id, roster_date, slot_no, shift_id) VALUES (?, ?, ?, ?, ?, ?, '2027-03-07', 1, ?)", [CAMPUS, Number(period.insertId), A.employmentId, A.term, D1, ORG, OFF_SHIFT]);
  await application(A, "APPROVED", [["2027-03-30", "LEAVE", 1], ["2027-03-31", "LEAVE", 1], ["2027-04-01", "LEAVE", 1]]);
  await application(B, "PENDING", [["2027-03-05", "HALF_LEAVE", 0.5]]);
  await application(C, "CANCELLED", [["2027-03-06", "LEAVE", 1]], { active: 0 });
  await application(X, "APPROVED", [["2027-03-30", "LEAVE", 1]]);
  const headUserId = await createUserWithRole({ roleCode: "VIEWER", campus: CAMPUS });
  await db.execute("INSERT INTO department_approvers (department_id, approver_kind, user_id, effective_from, is_active) VALUES (?, 'HEAD', ?, '2027-01-01', 1)", [D1, headUserId]);
  head = await actorFor(headUserId, CAMPUS);
});
afterAll(closePool);

describe("the department leave calendar on MySQL", () => {
  it("shows approved leave, waiting leave (half a day marked) and a weekly off; a cancelled leave is not shown", async () => {
    const march = await get(head);
    expect(cellsOf(march, A)["2027-03-30"]).toEqual({ kind: "LEAVE" });
    expect(cellsOf(march, A)["2027-03-31"]).toEqual({ kind: "LEAVE" });
    expect(cellsOf(march, A)["2027-03-07"]).toEqual({ kind: "WEEK_OFF" });
    expect(cellsOf(march, B)["2027-03-05"]).toEqual({ kind: "WAITING", half: true });
    expect(cellsOf(march, C)["2027-03-06"]).toBeUndefined();
  });

  it("a leave across a month end is in both months", async () => {
    const april = await get(head, {}, "2027-04");
    expect(cellsOf(april, A)["2027-04-01"]).toEqual({ kind: "LEAVE" });
    expect(cellsOf(april, A)["2027-03-31"]).toBeUndefined(); // not a day of April
    expect(april.days).toHaveLength(30);
    expect(april.canGoForward).toBe(true);
  });

  it("counts the approved leave per day for the department only: another department's leave on the same day is not in a head's count", async () => {
    const march = await get(head);
    expect(march.onLeavePerDay["2027-03-30"]).toBe("1.0"); // A only; X belongs to the other department
    expect(march.onLeavePerDay["2027-03-31"]).toBe("1.0");
    expect(march.onLeavePerDay["2027-03-05"]).toBeUndefined(); // waiting leave is not counted
    expect(march.onLeavePerDay["2027-03-06"]).toBeUndefined(); // cancelled leave is not counted
  });

  it("never carries the kind of leave or the reason, in the cells, the counts or anywhere else", async () => {
    const text = JSON.stringify(await get(head));
    expect(text).not.toContain(TYPE_NAME);
    expect(text).not.toContain("XCAL");
    expect(text).not.toContain("Chest pain");
  });

  it("a head sees only the people of their own department", async () => {
    const march = await get(head);
    const ids = march.people.map((person) => person.employmentId);
    expect(ids).toEqual(expect.arrayContaining([A.employmentId, B.employmentId, C.employmentId]));
    expect(ids).not.toContain(X.employmentId);
    expect(march.mode).toBe("HEAD");
    await expect(get(head, { departmentId: D2 })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("campus-wide HR sees the other department too, and a month more than a year ahead is refused", async () => {
    const admin = await actorFor(await createUserWithRole({ roleCode: "ADMIN", campus: CAMPUS }), CAMPUS);
    const march = await get(admin);
    expect(march.mode).toBe("HR");
    expect(cellsOf(march, X)["2027-03-30"]).toEqual({ kind: "LEAVE" });
    expect(Number(march.onLeavePerDay["2027-03-30"])).toBeGreaterThanOrEqual(2); // A and X at least: everyone in the selection (earlier runs may have left more)
    await expect(get(admin, {}, "2028-06")).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("an employee with no right and no department to head gets nothing", async () => {
    const stranger = await actorFor(await createUserWithRole({ roleCode: "VIEWER", campus: CAMPUS }), CAMPUS);
    await expect(get(stranger)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
