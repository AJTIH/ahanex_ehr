import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { actorFor } from "../../../../test-support/integration-actor.js";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

const { approvalService } = await import("@/features/approval/services/approvalService");
const { executionService } = await import("@/features/approval/services/executionService");
const { clockOn } = await import("@/features/attendance/rules/day-status");
const { readEmployeeMonth, resolveMonth } = await import("@/features/attendance/services/attendanceMonthReader");
const { regularizationService } = await import("@/features/attendance-request/services/regularizationService");
const { oneHourService } = await import("@/features/attendance-request/services/oneHourService");
const { myRequestsReadService } = await import("@/features/attendance-request/services/myRequestsReadService");

// Both requests end to end against a real MySQL (migrations 0074-0076, 0083): a published roster for March 2027, one employee with a login, a head and an incharge of the
// department, the five approval workflows, the request, its approval through the real engine and the attendance sheet reading the day. "Now" is 20 March 2027, 12:00 India
// time (the services take the clock as an option), so 19 March is a past day and 22 March is ahead.
let CAMPUS;
let ORG;
let DEPARTMENT;
let NO_INCHARGE_DEPARTMENT;
let HEAD_DEPARTMENT; // a ward with an incharge whose head is an employee of the flow (headEmp)
let SHIFT;
let TERMINAL;
let employee; // { employmentId, term, userId, actor }
let colleague; // an employee of the department with no incharge
let headEmp; // an employee who is also a head of the ward (it has an incharge): their own requests are the head kind
let head; // { userId, actor }
let incharge;
let hr;
let itDesk;
let mgmt;
const workflows = [];
const NOW = clockOn("2027-03-20", "12:00");
const LATER = clockOn("2027-03-24", "12:00");
let sourceId = 11_000_000 + Math.floor(Math.random() * 100_000);

let ROLE; // a role holding HR.MYATTEND.ACCESS (and so a campus role: the approval engine counts a user with a role at the campus as active)
const newUser = async (label) => {
  const id = Number((await db.execute("INSERT INTO users (username, display_name, password_hash, status) VALUES (?, ?, 'x', 'ACTIVE')", [unique(label).toLowerCase(), label]))[0].insertId);
  await db.execute("INSERT INTO user_role_assignments (user_id, role_id, campus_id) VALUES (?, ?, ?)", [id, ROLE, CAMPUS]);
  return id;
};

async function newEmployee(department) {
  const [p] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Request flow person")]);
  const term = await createTestEmployee({ campusId: CAMPUS, personId: p.insertId, organizationId: ORG, termStart: "2026-01-05" });
  const employmentId = Number((await one("SELECT employment_id FROM employees WHERE id = ?", [term])).employment_id);
  const designation = Number((await db.execute("INSERT INTO designations (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("RF").slice(0, 28), unique("Request flow designation")]))[0].insertId);
  await db.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, '2026-01-05')", [term, ORG, department, designation]);
  const userId = await newUser("it_reqflow_emp");
  await db.execute("UPDATE users SET person_id = ? WHERE id = ?", [p.insertId, userId]);
  return { employmentId, term, userId, personId: Number(p.insertId), department, actor: { ...(await actorFor(userId, CAMPUS)), personId: Number(p.insertId) } };
}

// A workflow for one kind: stages = [[name, source, userId | null, skippable]].
async function workflow(kind, stages) {
  const workflowId = Number((await db.execute("INSERT INTO approval_workflows (campus_id, organization_id, document_type, code, name, scope, is_active) VALUES (?, ?, ?, ?, ?, 'ORGANIZATION', 1)", [CAMPUS, ORG, kind, unique("RF").slice(0, 38), unique(`Request flow ${kind}`)]))[0].insertId);
  workflows.push(workflowId);
  const versionId = Number((await db.execute("INSERT INTO approval_workflow_versions (workflow_id, version_no, status, published_at) VALUES (?, 1, 'PUBLISHED', NOW(3))", [workflowId]))[0].insertId);
  for (const [index, [name, source, userId, skippable]] of stages.entries()) {
    const stageId = Number((await db.execute("INSERT INTO approval_workflow_stages (version_id, stage_no, name, stage_type, completion_rule, skip_if_no_approver) VALUES (?, ?, ?, 'APPROVAL', 'ANY', ?)", [versionId, index + 1, name, skippable ? 1 : 0]))[0].insertId);
    await db.execute(source === "PERSON" ? "INSERT INTO approval_stage_approvers (stage_id, source, user_id) VALUES (?, ?, ?)" : "INSERT INTO approval_stage_approvers (stage_id, source) VALUES (?, ?)", source === "PERSON" ? [stageId, source, userId] : [stageId, source]);
  }
}

const rosterDay = (who, periodId, date) =>
  db.execute("INSERT INTO roster_entries (campus_id, period_id, employment_id, employee_id, department_id, organization_id, roster_date, slot_no, shift_id) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)", [CAMPUS, periodId, who.employmentId, who.term, who.department, ORG, date, SHIFT]);
const punch = (who, at) =>
  db.execute("INSERT INTO attendance_punches (campus_id, source_id, source_code, employment_id, punched_at, match_status, terminal_sn) VALUES (?, ?, 'X', ?, ?, 'MATCHED', ?)", [CAMPUS, ++sourceId, who.employmentId, at, TERMINAL]);
const rowOf = async (who, date, nowMs = NOW) =>
  (await readEmployeeMonth({ campusId: CAMPUS, header: { employmentId: who.employmentId, organizationId: ORG, startedOn: "2026-01-05", endedOn: null }, bounds: resolveMonth("2027-03", nowMs).bounds, nowMs })).rows.find((r) => r.date === date);
const assignment = async (requestId, userId) => Number((await one("SELECT a.id FROM approval_assignments a JOIN approval_request_stages s ON s.id = a.request_stage_id WHERE s.request_id = ? AND a.user_id = ? AND a.status = 'PENDING'", [requestId, userId])).id);
const approveBy = async (requestId, who) => {
  const decided = await approvalService.decide(who.actor, await assignment(requestId, who.userId), { outcome: "APPROVED" });
  return decided;
};
const finish = (requestId, who) => executionService.run(who.actor, requestId);
const regRow = (id) => one("SELECT status, approval_kind, nth_in_year, nth_in_month, approval_request_id FROM attendance_regularizations WHERE id = ?", [id]);
const ohRow = (id) => one("SELECT status, nth_in_year, nth_in_month, approval_request_id FROM one_hour_permissions WHERE id = ?", [id]);
const pendingUsers = async (requestId) => (await db.query("SELECT a.user_id FROM approval_assignments a JOIN approval_request_stages s ON s.id = a.request_stage_id WHERE s.request_id = ? AND a.status = 'PENDING' ORDER BY a.user_id", [requestId]))[0].map((r) => Number(r.user_id));
const regInput = (date, over = {}) => ({ date, missing: "OUT", claimedIn: "", claimedOut: "17:00", reason: "Forgot to punch out", ...over });

beforeAll(async () => {
  CAMPUS = await campusId();
  ROLE = Number((await db.execute("INSERT INTO roles (code, name, is_system) VALUES (?, ?, 0)", [unique("RF").slice(0, 38), unique("Request flow people")]))[0].insertId);
  await db.execute("INSERT IGNORE INTO role_permissions (role_id, permission_id) SELECT ?, p.id FROM permissions p WHERE p.code IN ('HR.MYATTEND.ACCESS', 'CAMPUS.ACCESS')", [ROLE]);
  const free = await one(
    "SELECT o.id FROM organizations o WHERE o.campus_id = ? AND NOT EXISTS (SELECT 1 FROM approval_workflows w WHERE w.organization_id = o.id AND w.is_active = 1 AND w.document_type IN ('MISSED_PUNCH','MISSED_PUNCH_L2','MISSED_PUNCH_L3','MISSED_PUNCH_MONTH','ONE_HOUR')) ORDER BY o.id LIMIT 1",
    [CAMPUS],
  );
  ORG = Number(free.id);
  const dept = async (name) => Number((await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("RF").slice(0, 28), unique(name)]))[0].insertId);
  DEPARTMENT = await dept("Request flow ward");
  NO_INCHARGE_DEPARTMENT = await dept("Request flow office");
  HEAD_DEPARTMENT = await dept("Request flow head ward");
  SHIFT = Number((await db.execute("INSERT INTO shifts (campus_id, code, name, kind, start_time, end_time) VALUES (?, ?, ?, 'WORK', '09:00', '17:00')", [CAMPUS, unique("RS").slice(0, 18), unique("Request flow shift")]))[0].insertId);
  TERMINAL = unique("SNRF").slice(0, 40);
  await db.execute("INSERT INTO attendance_terminals (campus_id, terminal_sn, alias, area, counts_for_attendance) VALUES (?, ?, 'Main gate', NULL, 1)", [CAMPUS, TERMINAL]);
  head = { userId: await newUser("it_reqflow_head") };
  incharge = { userId: await newUser("it_reqflow_incharge") };
  hr = { userId: await newUser("it_reqflow_hr") };
  itDesk = { userId: await newUser("it_reqflow_it") };
  mgmt = { userId: await newUser("it_reqflow_mgmt") };
  for (const who of [head, incharge, hr, itDesk, mgmt]) who.actor = await actorFor(who.userId, CAMPUS);
  await db.execute("INSERT INTO department_approvers (department_id, approver_kind, user_id, effective_from, is_active) VALUES (?, 'HEAD', ?, '2020-01-01', 1)", [DEPARTMENT, head.userId]);
  await db.execute("INSERT INTO department_approvers (department_id, approver_kind, user_id, effective_from, is_active) VALUES (?, 'INCHARGE', ?, '2020-01-01', 1)", [DEPARTMENT, incharge.userId]);
  await db.execute("INSERT INTO department_approvers (department_id, approver_kind, user_id, effective_from, is_active) VALUES (?, 'HEAD', ?, '2020-01-01', 1)", [NO_INCHARGE_DEPARTMENT, head.userId]);
  employee = await newEmployee(DEPARTMENT);
  colleague = await newEmployee(NO_INCHARGE_DEPARTMENT);
  headEmp = await newEmployee(HEAD_DEPARTMENT);
  await db.execute("INSERT INTO department_approvers (department_id, approver_kind, user_id, effective_from, is_active) VALUES (?, 'HEAD', ?, '2020-01-01', 1)", [HEAD_DEPARTMENT, headEmp.userId]);
  await db.execute("INSERT INTO department_approvers (department_id, approver_kind, user_id, effective_from, is_active) VALUES (?, 'INCHARGE', ?, '2020-01-01', 1)", [HEAD_DEPARTMENT, incharge.userId]);

  // The five workflows (HR builds these by hand in the real system). The head's stage can be skipped (the head cannot approve their own request).
  const headStage = ["Head of department", "DEPT_HEAD", null, true];
  const hrStage = ["HR", "PERSON", hr.userId, false];
  const itStage = ["IT", "PERSON", itDesk.userId, false];
  const mgmtStage = ["Management", "PERSON", mgmt.userId, false];
  await workflow("MISSED_PUNCH", [headStage, hrStage]);
  await workflow("MISSED_PUNCH_L2", [headStage, hrStage, itStage]);
  await workflow("MISSED_PUNCH_L3", [headStage, hrStage, itStage, mgmtStage]);
  await workflow("MISSED_PUNCH_MONTH", [headStage, hrStage, mgmtStage]);
  await workflow("ONE_HOUR", [["Incharge, or the HoD", "DEPT_INCHARGE_OR_HEAD", null, false]]);
  await workflow("ONE_HOUR_HEAD", [["Head of HR", "PERSON", hr.userId, false]]);

  for (const who of [employee, colleague]) {
    const [period] = await db.execute("INSERT INTO roster_periods (campus_id, department_id, period_month, status) VALUES (?, ?, '2027-03-01', 'PUBLISHED')", [CAMPUS, who.department]);
    for (const date of ["2027-03-01", "2027-03-02", "2027-03-03", "2027-03-04", "2027-03-05", "2027-03-08", "2027-03-09", "2027-03-10", "2027-03-11", "2027-03-12", "2027-03-15", "2027-03-16", "2027-03-17", "2027-03-18", "2027-03-19", "2027-03-22", "2027-03-23", "2027-03-24", "2027-03-25"]) {
      await rosterDay(who, Number(period.insertId), date);
    }
  }
  const [headPeriod] = await db.execute("INSERT INTO roster_periods (campus_id, department_id, period_month, status) VALUES (?, ?, '2027-03-01', 'PUBLISHED')", [CAMPUS, HEAD_DEPARTMENT]);
  await rosterDay(headEmp, Number(headPeriod.insertId), "2027-03-25");
});
afterAll(async () => {
  for (const id of workflows) await db.execute("UPDATE approval_workflows SET is_active = 0 WHERE id = ?", [id]);
  await closePool();
});

describe("a missed-punch request, end to end", () => {
  it("previews the request: the day as it reads, the deadline, the first request of the year and the approval steps", async () => {
    await punch(employee, "2027-03-19 03:30:00.000"); // 09:00 India time, no out punch: a missed punch
    const preview = await regularizationService.preview(employee.actor, regInput("2027-03-19"), { nowMs: NOW });
    expect(preview).toMatchObject({ date: "2027-03-19", nth: 1, monthNth: 1, kind: "MISSED_PUNCH", deadline: "2027-03-21", noWorkflow: false, errors: [] });
    expect(preview.steps.map((s) => s.name)).toEqual(["Head of department", "HR"]);
    expect(preview.dayText).toBe("Missed punch");
  });

  it("sends it: the request is saved PENDING, the approval starts at the head, and the sheet keeps A with a note (never UA)", async () => {
    const sent = await regularizationService.submit(employee.actor, regInput("2027-03-19"), { nowMs: NOW });
    expect(sent.requestNo).toMatch(/^MP-\d{4}-\d{6}$/);
    const saved = await regRow(sent.requestId);
    expect(saved).toMatchObject({ status: "PENDING", approval_kind: "MISSED_PUNCH", nth_in_year: 1, nth_in_month: 1 });
    expect(await pendingUsers(Number(saved.approval_request_id))).toEqual([head.userId]);
    const row = await rowOf(employee, "2027-03-19");
    expect(row).toMatchObject({ status: "MISSED_PUNCH", statusCode: "A", waitingRegularisation: true, unauthorised: false });
  });

  it("refuses a second request for the same day", async () => {
    await expect(regularizationService.submit(employee.actor, regInput("2027-03-19"), { nowMs: NOW })).rejects.toMatchObject({ code: expect.stringMatching(/CONFLICT|VALIDATION_ERROR/) });
  });

  it("the head then HR approve it and the day reads MPP, present, with no deduction", async () => {
    const mine = await myRequestsReadService.getMyRequests(employee.actor, {}, { nowMs: NOW });
    const requestId = mine.regularizations.items.find((r) => r.date === "2027-03-19").requestId;
    await approveBy(requestId, head);
    expect(await pendingUsers(requestId)).toEqual([hr.userId]);
    const last = await approveBy(requestId, hr);
    expect(last.status).toBe("APPROVED");
    await finish(requestId, hr);
    const row = await rowOf(employee, "2027-03-19");
    expect(row).toMatchObject({ status: "REGULARISED", statusCode: "MPP", unauthorised: false, deductionDays: 0 });
    const month = await readEmployeeMonth({ campusId: CAMPUS, header: { employmentId: employee.employmentId, organizationId: ORG, startedOn: "2026-01-05", endedOn: null }, bounds: resolveMonth("2027-03", NOW).bounds, nowMs: NOW });
    expect(month.summary).toMatchObject({ regularised: 1 });
  });

  it("refuses a day after its deadline, naming the last day", async () => {
    await expect(regularizationService.submit(employee.actor, regInput("2027-03-10"), { nowMs: NOW })).rejects.toThrow(/The last day to ask for 10-03-2027 was 12-03-2027/);
    expect((await regularizationService.preview(employee.actor, regInput("2027-03-10"), { nowMs: NOW })).errors[0]).toContain("The last day");
  });

  it("withdrawing a waiting request frees the day: it reads as before and can be asked for again", async () => {
    await punch(colleague, "2027-03-18 03:30:00.000");
    const sent = await regularizationService.submit(colleague.actor, regInput("2027-03-18"), { nowMs: NOW });
    expect((await rowOf(colleague, "2027-03-18")).waitingRegularisation).toBe(true);
    await expect(regularizationService.withdraw(employee.actor, sent.requestId)).rejects.toMatchObject({ code: "NOT_FOUND" }); // not the sender
    await expect(regularizationService.withdraw(colleague.actor, sent.requestId)).resolves.toEqual({ ok: true });
    expect((await regRow(sent.requestId)).status).toBe("WITHDRAWN");
    expect(await rowOf(colleague, "2027-03-18")).toMatchObject({ waitingRegularisation: false, statusCode: "A" });
    const again = await regularizationService.submit(colleague.actor, regInput("2027-03-18"), { nowMs: NOW });
    expect(again.requestId).not.toBe(sent.requestId);
  });

  it("a rejection ends the request and the day reads as an absence again", async () => {
    const mine = await myRequestsReadService.getMyRequests(colleague.actor, {}, { nowMs: NOW });
    const live = mine.regularizations.items.find((r) => r.status === "PENDING");
    // The colleague's department has the same head; the head rejects.
    const rejected = await approvalService.decide(head.actor, await assignment(live.requestId, head.userId), { outcome: "REJECTED", comment: "Not enough" });
    expect(rejected.status).toBe("REJECTED");
    expect((await regRow(live.id)).status).toBe("REJECTED");
    expect(await rowOf(colleague, "2027-03-18")).toMatchObject({ waitingRegularisation: false, statusCode: "A", status: "MISSED_PUNCH" });
  });

  it("the chain grows with the requests of the year: after three live ones the next goes HOD, HR, IT", async () => {
    for (const date of ["2027-01-12", "2027-01-13", "2027-01-14"]) {
      await db.execute(
        `INSERT INTO attendance_regularizations (campus_id, request_no, request_year, employment_id, employee_id, organization_id, shift_date, missing, claimed_out, reason, status, approval_kind, nth_in_year, nth_in_month, applied_by)
         VALUES (?, ?, 2027, ?, ?, ?, ?, 'OUT', '17:00:00', 'Earlier request', 'APPROVED', 'MISSED_PUNCH', 1, 1, ?)`,
        [CAMPUS, 7_000_000_000 + Math.floor(Math.random() * 900_000_000), colleague.employmentId, colleague.term, ORG, date, colleague.userId],
      );
    }
    await punch(colleague, "2027-03-17 03:30:00.000");
    const preview = await regularizationService.preview(colleague.actor, regInput("2027-03-17"), { nowMs: NOW });
    expect(preview).toMatchObject({ nth: 4, kind: "MISSED_PUNCH_L2" }); // three live ones (the withdrawn and the rejected are not counted) and this one
  });
});

describe("a one-hour permission, end to end", () => {
  it("previews the permitted hour and the limits for a future working day", async () => {
    const preview = await oneHourService.preview(employee.actor, { date: "2027-03-22", reason: "Family matter" }, { nowMs: NOW });
    expect(preview).toMatchObject({ date: "2027-03-22", nth: 1, monthNth: 1, limit: 6, monthLimit: 1, shiftEnd: "17:00", permittedFrom: "16:00", permittedTo: "17:00", noWorkflow: false, errors: [] });
    expect(preview.steps.map((s) => s.name)).toEqual(["Incharge, or the HoD"]);
  });

  it("goes to the incharge when the department has one, and to the head when it has none", async () => {
    const mine = await oneHourService.submit(employee.actor, { date: "2027-03-22", reason: "Family matter" }, { nowMs: NOW });
    expect(mine.requestNo).toMatch(/^OH-\d{4}-\d{6}$/);
    const row = await ohRow(mine.requestId);
    expect(row).toMatchObject({ status: "PENDING", nth_in_year: 1, nth_in_month: 1 });
    expect(await pendingUsers(Number(row.approval_request_id))).toEqual([incharge.userId]); // the head is not asked: the ward has an incharge
    const theirs = await oneHourService.submit(colleague.actor, { date: "2027-03-22", reason: "Family matter" }, { nowMs: NOW });
    expect(await pendingUsers(Number((await ohRow(theirs.requestId)).approval_request_id))).toEqual([head.userId]); // no incharge: the head decides
  });


  it("a head of department's own request is sent as the head kind: it goes to the person HR named for heads, never to the incharge of their own ward", async () => {
    const preview = await oneHourService.preview(headEmp.actor, { date: "2027-03-25", reason: "Head asks" }, { nowMs: NOW });
    expect(preview.steps.map((st) => st.name)).toEqual(["Head of HR"]);
    expect(preview.errors).toEqual([]);
    const sent = await oneHourService.submit(headEmp.actor, { date: "2027-03-25", reason: "Head asks" }, { nowMs: NOW });
    const row = await ohRow(sent.requestId);
    expect(await pendingUsers(Number(row.approval_request_id))).toEqual([hr.userId]); // not incharge.userId: the incharge is their subordinate
    expect((await one("SELECT document_type FROM approval_requests WHERE id = ?", [Number(row.approval_request_id)])).document_type).toBe("ONE_HOUR_HEAD");
    await approveBy(Number(row.approval_request_id), hr);
    await finish(Number(row.approval_request_id), hr);
    expect((await ohRow(sent.requestId)).status).toBe("APPROVED");
  });

  it("only one a month: a second for the same month is refused", async () => {
    await expect(oneHourService.submit(employee.actor, { date: "2027-03-23", reason: "Another matter" }, { nowMs: NOW })).rejects.toThrow(/limit is 1 a month/);
  });

  it("the incharge approves it; the sheet reads OHP when the employee punched in and left in the permitted hour, and P when they stayed", async () => {
    const mine = await myRequestsReadService.getMyRequests(employee.actor, {}, { nowMs: NOW });
    const request = mine.permissions.items.find((r) => r.date === "2027-03-22");
    const approved = await approveBy(request.requestId, incharge);
    expect(approved.status).toBe("APPROVED");
    await finish(request.requestId, incharge);
    expect((await ohRow(request.id)).status).toBe("APPROVED");
    await punch(employee, "2027-03-22 03:30:00.000"); // in 09:00
    await punch(employee, "2027-03-22 11:00:00.000"); // out 16:30 India time
    expect(await rowOf(employee, "2027-03-22", LATER)).toMatchObject({ status: "PRESENT", statusCode: "OHP", earlyGoing: false, deductionDays: 0, permissionUsed: true });
  });

  it("with no punch in, the permission does nothing", async () => {
    // 2027-03-23 has an approved permission written directly (the month limit blocks a second request) and no punches at all
    await db.execute(
      `INSERT INTO one_hour_permissions (campus_id, permission_no, permission_year, employment_id, employee_id, organization_id, permission_date, shift_end, permitted_from, permitted_to, reason, status, nth_in_year, nth_in_month, applied_by)
       VALUES (?, ?, 2027, ?, ?, ?, '2027-03-23', '17:00:00', '16:00:00', '17:00:00', 'Direct', 'APPROVED', 2, 2, ?)`,
      [CAMPUS, 7_000_000_000 + Math.floor(Math.random() * 900_000_000), employee.employmentId, employee.term, ORG, employee.userId],
    );
    expect(await rowOf(employee, "2027-03-23", LATER)).toMatchObject({ status: "ABSENT", permissionUsed: false });
  });

  it("refuses a day that has passed and a day with no work shift", async () => {
    await expect(oneHourService.submit(employee.actor, { date: "2027-03-19", reason: "Too late" }, { nowMs: NOW })).rejects.toThrow(/before the day/);
    await expect(oneHourService.submit(employee.actor, { date: "2027-03-27", reason: "Weekend" }, { nowMs: NOW })).rejects.toThrow(/No work shift/);
  });

  it("an approved permission can be cancelled before its day, and the place in the limits is free again", async () => {
    const colleagueMine = await myRequestsReadService.getMyRequests(colleague.actor, {}, { nowMs: NOW });
    const request = colleagueMine.permissions.items.find((r) => r.date === "2027-03-22");
    await approveBy(request.requestId, head);
    await finish(request.requestId, head);
    await expect(oneHourService.cancel(employee.actor, request.id, {}, { nowMs: NOW })).rejects.toMatchObject({ code: "NOT_FOUND" }); // not their own
    await expect(oneHourService.cancel(colleague.actor, request.id, {}, { nowMs: LATER })).rejects.toThrow(/before its day/);
    await expect(oneHourService.cancel(colleague.actor, request.id, { reason: "Plans changed" }, { nowMs: NOW })).resolves.toEqual({ ok: true });
    expect((await ohRow(request.id)).status).toBe("CANCELLED");
    const again = await oneHourService.preview(colleague.actor, { date: "2027-03-23", reason: "Another day" }, { nowMs: NOW });
    expect(again.errors).toEqual([]);
  });

  it("the year's limit: with six live ones in the employee year the seventh is refused", async () => {
    for (const [i, date] of ["2027-01-05", "2027-01-19", "2027-02-02", "2027-02-09", "2027-02-16", "2027-02-23"].entries()) { // all inside the employee year 5 Jan 2027 to 4 Jan 2028
      await db.execute(
        `INSERT INTO one_hour_permissions (campus_id, permission_no, permission_year, employment_id, employee_id, organization_id, permission_date, shift_end, permitted_from, permitted_to, reason, status, nth_in_year, nth_in_month, applied_by)
         VALUES (?, ?, 2026, ?, ?, ?, ?, '17:00:00', '16:00:00', '17:00:00', 'Earlier', 'APPROVED', ?, 1, ?)`,
        [CAMPUS, 7_100_000_000 + Math.floor(Math.random() * 900_000_000), colleague.employmentId, colleague.term, ORG, date, i + 1, colleague.userId],
      );
    }
    const preview = await oneHourService.preview(colleague.actor, { date: "2027-03-25", reason: "One too many" }, { nowMs: NOW });
    expect(preview.errors.join(" ")).toMatch(/already used 6 of 6/);
  });

  it("a login with no linked person is told so, and nothing is written", async () => {
    const loose = { ...(await actorFor(await newUser("it_reqflow_loose"), CAMPUS)), personId: null };
    await expect(oneHourService.preview(loose, { date: "2027-03-22", reason: "No person" }, { nowMs: NOW })).rejects.toThrow(/not linked to an employee/);
    await expect(regularizationService.submit(loose, regInput("2027-03-19"), { nowMs: NOW })).rejects.toThrow(/not linked to an employee/);
  });
});

describe("who may use the requests", () => {
  it("a login without the My attendance right is refused everywhere, and nothing is written", async () => {
    const [{ insertId }] = await db.execute("INSERT INTO users (username, display_name, password_hash, status) VALUES (?, ?, 'x', 'ACTIVE')", [unique("it_reqflow_none").toLowerCase(), "No right"]);
    const nobody = { ...(await actorFor(Number(insertId), CAMPUS)), personId: employee.personId };
    const before = Number((await one("SELECT COUNT(*) AS n FROM attendance_regularizations")).n) + Number((await one("SELECT COUNT(*) AS n FROM one_hour_permissions")).n);
    await expect(regularizationService.preview(nobody, regInput("2027-03-19"), { nowMs: NOW })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(regularizationService.submit(nobody, regInput("2027-03-19"), { nowMs: NOW })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(oneHourService.submit(nobody, { date: "2027-03-24", reason: "No right" }, { nowMs: NOW })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(myRequestsReadService.getMyRequests(nobody, {}, { nowMs: NOW })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const after = Number((await one("SELECT COUNT(*) AS n FROM attendance_regularizations")).n) + Number((await one("SELECT COUNT(*) AS n FROM one_hour_permissions")).n);
    expect(after).toBe(before);
  });
});
