import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { actorFor } from "../../../../test-support/integration-actor.js";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

const { clockOn } = await import("@/features/attendance/rules/day-status");
const { leaveFollowUpService } = await import("@/features/leave-application/services/leaveFollowUpService");

// The Not applied list against a real MySQL (migrations 0074-0076, 0080, 0081): two departments with a published roster for March 2027, one person each; a head
// of the first department sees only their own people. For the first person: an approved leave (not listed), a leave waiting for approval (not listed as absent), a
// day with punches (present) and two days with nothing (UA once the time to put it right has passed, A before). "Now" is 20 March 2027, 12:00 India time.
let CAMPUS;
let ORG;
let D1;
let D2;
let SHIFT;
let TYPE;
let P1;
let P2;
let head; // actor heading D1
const NOW = clockOn("2027-03-20", "12:00");
let sourceId = 9_000_000 + Math.floor(Math.random() * 100_000);
let sequence = 6_500_000_000 + Math.floor(Math.random() * 1_000_000);

const dept = async (name) => Number((await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("UN").slice(0, 28), unique(name)]))[0].insertId);
async function newPerson(label, department) {
  const [p] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique(label)]);
  const term = await createTestEmployee({ campusId: CAMPUS, personId: p.insertId, organizationId: ORG, termStart: "2026-01-05" });
  const employmentId = Number((await one("SELECT employment_id FROM employees WHERE id = ?", [term])).employment_id);
  const designation = Number((await db.execute("INSERT INTO designations (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("UN").slice(0, 28), unique("Unapplied designation")]))[0].insertId);
  await db.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, '2026-01-05')", [term, ORG, department, designation]);
  const empNo = Number((await one("SELECT employee_no FROM employees WHERE id = ?", [term])).employee_no);
  return { term, employmentId, empNo, department };
}
async function application(p, status, date) {
  sequence += 1;
  const id = Number((await db.execute(
    `INSERT INTO leave_applications (campus_id, application_no, application_year, employment_id, employee_id, organization_id, department_id, leave_type_id, from_date, to_date, leave_days, reason, status, applied_by)
     VALUES (?, ?, 2027, ?, ?, ?, ?, ?, ?, ?, 1.0, 'Unapplied list test', ?, (SELECT id FROM users ORDER BY id LIMIT 1))`,
    [CAMPUS, sequence, p.employmentId, p.term, ORG, p.department, TYPE, date, date, status],
  ))[0].insertId);
  await db.execute("INSERT INTO leave_application_days (application_id, employment_id, leave_date, day_kind, leave_type_id, days, is_active) VALUES (?, ?, ?, 'LEAVE', ?, 1.0, 1)", [id, p.employmentId, date, TYPE]);
}
const punch = (p, at, terminal) =>
  db.execute("INSERT INTO attendance_punches (campus_id, source_id, source_code, employment_id, punched_at, match_status, terminal_sn) VALUES (?, ?, 'X', ?, ?, 'MATCHED', ?)", [CAMPUS, ++sourceId, p.employmentId, at, terminal]);
const rosterDay = (p, periodId, date) =>
  db.execute("INSERT INTO roster_entries (campus_id, period_id, employment_id, employee_id, department_id, organization_id, roster_date, slot_no, shift_id) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)", [CAMPUS, periodId, p.employmentId, p.term, p.department, ORG, date, SHIFT]);
const get = (actor, query = {}, monthText = "") => leaveFollowUpService.getUnapplied(actor, { q: "Unapplied", ...query }, monthText, { nowMs: NOW });

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  D1 = await dept("Unapplied dept one");
  D2 = await dept("Unapplied dept two");
  SHIFT = Number((await db.execute("INSERT INTO shifts (campus_id, code, name, kind, start_time, end_time) VALUES (?, ?, ?, 'WORK', '09:00', '17:00')", [CAMPUS, unique("US").slice(0, 18), unique("Unapplied shift")]))[0].insertId);
  TYPE = Number((await db.execute("INSERT INTO leave_types (campus_id, code, name, gender_restriction, doctors_only, is_active, year_basis, attendance_code) VALUES (?, ?, ?, 'ANY', 0, 1, 'COMMON_DATE', 'XUN')", [CAMPUS, unique("U").slice(-10), unique("Unapplied type")]))[0].insertId);
  const terminal = unique("SNUN").slice(0, 40);
  await db.execute("INSERT INTO attendance_terminals (campus_id, terminal_sn, alias, area, counts_for_attendance) VALUES (?, ?, 'Main gate', NULL, 1)", [CAMPUS, terminal]);
  P1 = await newPerson("Unapplied one", D1);
  P2 = await newPerson("Unapplied two", D2);
  for (const [department, person, dates] of [[D1, P1, ["2027-03-03", "2027-03-04", "2027-03-05", "2027-03-08", "2027-03-19"]], [D2, P2, ["2027-03-08"]]]) {
    const [period] = await db.execute("INSERT INTO roster_periods (campus_id, department_id, period_month, status) VALUES (?, ?, '2027-03-01', 'PUBLISHED')", [CAMPUS, department]);
    for (const date of dates) await rosterDay(person, Number(period.insertId), date);
  }
  await punch(P1, "2027-03-05 03:30:00.000", terminal); // 09:00 India time
  await punch(P1, "2027-03-05 11:30:00.000", terminal); // 17:00 India time
  await application(P1, "APPROVED", "2027-03-03");
  await application(P1, "PENDING", "2027-03-04");
  const headUserId = await createUserWithRole({ roleCode: "VIEWER", campus: CAMPUS });
  await db.execute("INSERT INTO department_approvers (department_id, approver_kind, user_id, effective_from, is_active) VALUES (?, 'HEAD', ?, '2027-01-01', 1)", [D1, headUserId]);
  head = await actorFor(headUserId, CAMPUS);
});
afterAll(closePool);

describe("Not applied: what a head of department sees", () => {
  it("lists the days with nothing: UA once the time to put it right has passed, A before; not the leave day, the waiting day or the day with punches", async () => {
    const result = await get(head);
    expect(result).toMatchObject({ mode: "HEAD", month: "2027-03", current: "2027-03" });
    const me = result.people.find((p) => p.employmentId === P1.employmentId);
    expect(me).toMatchObject({ empNo: String(P1.empNo) }); // the Emp No is shown as text
    expect(me.days.map((d) => [d.date, d.statusCode])).toEqual([["2027-03-08", "UA"], ["2027-03-19", "A"]]);
    expect(me.days.map((d) => d.punchText)).toEqual(["No punch", "No punch"]);
  });

  it("never lists a person of another department", async () => {
    const result = await get(head);
    expect(result.people.map((p) => p.employmentId)).not.toContain(P2.employmentId);
  });

  it("a department the head does not head is 'not found'; a user who is neither head nor HR is refused", async () => {
    await expect(get(head, { departmentId: D2 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const stranger = await actorFor(await createUserWithRole({ roleCode: "VIEWER", campus: CAMPUS }), CAMPUS);
    await expect(get(stranger)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("the waiting block holds only this department's applications that are waiting at a step (the test application has no approval step, so none)", async () => {
    const result = await get(head);
    expect(result.waiting.items.every((item) => item.waiting)).toBe(true);
    expect(JSON.stringify(result.waiting)).not.toContain("Unapplied list test"); // the reason is never in the list
  });

  it("the month is this month or last month only", async () => {
    await expect(get(head, {}, "2027-01")).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect((await get(head, {}, "2027-02")).month).toBe("2027-02");
  });
});

describe("Not applied: what HR sees", () => {
  it("campus-wide HR sees the people of every department, with the organization picker", async () => {
    const admin = await actorFor(await createUserWithRole({ roleCode: "ADMIN", campus: CAMPUS }), CAMPUS);
    const result = await get(admin);
    expect(result.mode).toBe("HR");
    expect(result.organizations.length).toBeGreaterThan(0);
    const ids = result.people.map((p) => p.employmentId);
    expect(ids).toContain(P1.employmentId);
    expect(ids).toContain(P2.employmentId);
    expect(result.people.find((p) => p.employmentId === P2.employmentId).days.map((d) => d.date)).toEqual(["2027-03-08"]);
  });

  it("cancelling the approved leave brings that day back onto the list at once", async () => {
    await db.execute("UPDATE leave_applications SET status = 'CANCELLED' WHERE employment_id = ? AND from_date = '2027-03-03'", [P1.employmentId]);
    await db.execute("UPDATE leave_application_days SET is_active = 0 WHERE employment_id = ? AND leave_date = '2027-03-03'", [P1.employmentId]);
    const result = await get(head);
    const me = result.people.find((p) => p.employmentId === P1.employmentId);
    expect(me.days.map((d) => d.date)).toEqual(["2027-03-03", "2027-03-08", "2027-03-19"]);
  });
});
