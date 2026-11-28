import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { actorFor } from "../../../../test-support/integration-actor.js";
import { campusId, closePool, createApproverUser, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";
import { nextEmployeeNo } from "../../../../test-support/employees.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

const { approvalService } = await import("@/features/approval/services/approvalService");
const { executionService } = await import("@/features/approval/services/executionService");
const ledger = await import("@/features/leave-balance/repositories/leaveLedgerRepository");
const { leaveApplicationService } = await import("@/features/leave-application/services/leaveApplicationService");

// Leave applications end to end against a real MySQL (migration 0080): send, the approval through a two-stage workflow, the ledger debit when the last
// stage approves, reject / withdraw / cancel freeing the days, the balance reserved by a waiting application, and the head applying for their own leave.
// One leave type with a monthly rule for the Permanent category and one employee of this file only; dates are far in the future (2030), so nothing is
// past-dated or locked, and no duty roster is published (every day is counted, flagged "not rostered").
let CAMPUS;
let ORG;
let CATEGORY;
let DEPARTMENT;
let DESIGNATION;
let TYPE;
let employee; // { employmentId, empNo, personId, userId, actor }
let head;
let hr;
let admin; // holds HR.LEAVE.CANCEL campus-wide
const workflows = [];

// The approval engine counts only people who hold a role at the campus (or are linked to one of its persons), so every login here gets a plain campus role.
async function newUser(label) {
  return createApproverUser(label, CAMPUS);
}

async function newEmployee() {
  const personId = Number((await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Leave flow person")]))[0].insertId);
  const employmentId = Number((await db.execute("INSERT INTO employments (campus_id, person_id, emp_id, started_on) VALUES (?, ?, ?, '2025-01-01')", [CAMPUS, personId, nextEmployeeNo() + 10_000_000_000]))[0].insertId);
  const empNo = nextEmployeeNo();
  const termId = Number((await db.execute("INSERT INTO employees (campus_id, person_id, employment_id, employment_category_id, organization_id, employee_no, term_start, status) VALUES (?, ?, ?, ?, ?, ?, '2025-01-01', 'ACTIVE')", [CAMPUS, personId, employmentId, CATEGORY, ORG, empNo]))[0].insertId);
  await db.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, '2025-01-01')", [termId, ORG, DEPARTMENT, DESIGNATION]);
  const userId = await newUser("it_leave_emp");
  await db.execute("UPDATE users SET person_id = ? WHERE id = ?", [personId, userId]);
  return { employmentId, empNo, personId, userId, actor: { ...(await actorFor(userId, CAMPUS)), personId } };
}

// One organization-wide workflow for both leave kinds: stage 1 "Head" (the named person; skipped when nobody else can act), stage 2 "HR".
async function useWorkflow({ headUserId, hrUserId }) {
  for (const id of workflows.splice(0)) await db.execute("UPDATE approval_workflows SET is_active = 0 WHERE id = ?", [id]);
  for (const kind of ["LEAVE", "LEAVE_DIRECTOR"]) {
    const workflowId = Number((await db.execute("INSERT INTO approval_workflows (campus_id, organization_id, document_type, code, name, scope, is_active) VALUES (?, ?, ?, ?, ?, 'ORGANIZATION', 1)", [CAMPUS, ORG, kind, unique("LV").slice(0, 38), unique("Leave workflow")]))[0].insertId);
    workflows.push(workflowId);
    const versionId = Number((await db.execute("INSERT INTO approval_workflow_versions (workflow_id, version_no, status, published_at) VALUES (?, 1, 'PUBLISHED', NOW(3))", [workflowId]))[0].insertId);
    const s1 = Number((await db.execute("INSERT INTO approval_workflow_stages (version_id, stage_no, name, stage_type, completion_rule, skip_if_no_approver) VALUES (?, 1, 'Head', 'APPROVAL', 'ANY', 1)", [versionId]))[0].insertId);
    await db.execute("INSERT INTO approval_stage_approvers (stage_id, source, user_id) VALUES (?, 'PERSON', ?)", [s1, headUserId]);
    const s2 = Number((await db.execute("INSERT INTO approval_workflow_stages (version_id, stage_no, name, stage_type, completion_rule) VALUES (?, 2, 'HR', 'APPROVAL', 'ANY')", [versionId]))[0].insertId);
    await db.execute("INSERT INTO approval_stage_approvers (stage_id, source, user_id) VALUES (?, 'PERSON', ?)", [s2, hrUserId]);
  }
}

const apply = (patch = {}, who = employee) => leaveApplicationService.submit(who.actor, { leaveTypeId: TYPE, from: "2030-03-04", to: "2030-03-04", session: "FULL", reason: "Family event", ...patch });
const application = (id) => one("SELECT status, leave_days, needs_director, rule_flags, approval_request_id FROM leave_applications WHERE id = ?", [id]);
const daysOf = async (id) => (await db.query("SELECT DATE_FORMAT(leave_date, '%Y-%m-%d') AS d, day_kind, days, is_active FROM leave_application_days WHERE application_id = ? ORDER BY leave_date", [id]))[0];
// The ledger balance of the test type in TENTHS of a day (the unit the ledger repository takes).
const balance = async () => Math.round(Number((await one("SELECT COALESCE(SUM(days), 0) AS total FROM leave_balance_entries WHERE employment_id = ? AND leave_type_id = ?", [employee.employmentId, TYPE])).total) * 10);
const assignment = async (requestId, userId) => Number((await one("SELECT a.id FROM approval_assignments a JOIN approval_request_stages s ON s.id = a.request_stage_id WHERE s.request_id = ? AND a.user_id = ? AND a.status = 'PENDING'", [requestId, userId])).id);
const stages = async (requestId) => (await db.query("SELECT stage_no, status FROM approval_request_stages WHERE request_id = ? ORDER BY stage_no", [requestId]))[0];
const credit = (tenths, key) => ledger.insertEntry({ campusId: CAMPUS, employmentId: employee.employmentId, leaveTypeId: TYPE, cycleStart: "2030-01-01", entryKind: "CREDIT", days: tenths, effectiveOn: "2030-01-01", creditKey: key, note: null, createdBy: null });
const approveBoth = async (requestId) => {
  await approvalService.decide(head.actor, await assignment(requestId, head.userId), { outcome: "APPROVED" });
  const result = await approvalService.decide(hr.actor, await assignment(requestId, hr.userId), { outcome: "APPROVED" });
  expect(result.status).toBe("APPROVED");
  return executionService.run(hr.actor, requestId);
};

beforeAll(async () => {
  CAMPUS = await campusId();
  const free = await one("SELECT o.id FROM organizations o WHERE o.campus_id = ? AND NOT EXISTS (SELECT 1 FROM approval_workflows w WHERE w.organization_id = o.id AND w.document_type IN ('LEAVE','LEAVE_DIRECTOR') AND w.is_active = 1) ORDER BY o.id LIMIT 1", [CAMPUS]);
  ORG = Number(free.id);
  CATEGORY = Number((await one("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = 'PERMANENT' ORDER BY id LIMIT 1", [CAMPUS])).id);
  DEPARTMENT = Number((await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("LF").slice(0, 28), unique("Leave flow dept")]))[0].insertId);
  DESIGNATION = Number((await db.execute("INSERT INTO designations (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("LF").slice(0, 28), unique("Leave flow designation")]))[0].insertId);
  TYPE = Number((await db.execute("INSERT INTO leave_types (campus_id, code, name, half_day_allowed, gender_restriction, doctors_only, is_active, year_basis) VALUES (?, ?, ?, 1, 'ANY', 0, 1, 'COMMON_DATE')", [CAMPUS, unique("F").slice(-10), unique("Leave flow type")]))[0].insertId);
  await db.execute("INSERT INTO leave_entitlements (leave_type_id, employment_category_id, days_per_year, credit_mode, min_service_months, max_balance, lapses_at_year_end, excludes_esi) VALUES (?, ?, 12, 'MONTHLY', 0, NULL, 0, 0)", [TYPE, CATEGORY]);
  employee = await newEmployee();
  const headUserId = await newUser("it_leave_head");
  const hrUserId = await newUser("it_leave_hr");
  head = { userId: headUserId, actor: await actorFor(headUserId, CAMPUS) };
  hr = { userId: hrUserId, actor: await actorFor(hrUserId, CAMPUS) };
  admin = await actorFor(await createUserWithRole({ roleCode: "ADMIN", campus: CAMPUS }), CAMPUS);
  await credit(120, "M:flow:1"); // 12.0 days
});
afterAll(async () => {
  for (const id of workflows) await db.execute("UPDATE approval_workflows SET is_active = 0 WHERE id = ?", [id]);
  await closePool();
});

describe("without a workflow", () => {
  it("refuses to send, with the 'No workflow created' message, and writes nothing", async () => {
    await expect(apply({ from: "2030-02-04", to: "2030-02-04" })).rejects.toThrow(/No workflow created for Leave application/);
    expect(Number((await one("SELECT COUNT(*) AS n FROM leave_applications WHERE employment_id = ? AND from_date = '2030-02-04'", [employee.employmentId])).n)).toBe(0);
  });
});

describe("sending and approving", () => {
  beforeAll(() => useWorkflow({ headUserId: head.userId, hrUserId: hr.userId }));

  it("writes the application with its days and starts the request at the head's stage; two applications for different dates are open together", async () => {
    const first = await apply({ from: "2030-03-04", to: "2030-03-05" });
    expect(first.applicationNo).toMatch(/^LV-\d{4}-\d{6}$/);
    expect(await application(first.applicationId)).toMatchObject({ status: "PENDING", needs_director: 0 });
    expect(Number((await application(first.applicationId)).leave_days)).toBe(2);
    expect((await daysOf(first.applicationId)).map((d) => [d.d, d.day_kind, Number(d.days)])).toEqual([["2030-03-04", "LEAVE", 1], ["2030-03-05", "LEAVE", 1]]);
    const requestId = Number((await application(first.applicationId)).approval_request_id);
    expect((await stages(requestId)).map((s) => s.status)).toEqual(["ACTIVE", "WAITING"]);
    const second = await apply({ from: "2030-03-11", to: "2030-03-11" });
    expect(second.applicationId).not.toBe(first.applicationId);
    const subject = await one("SELECT subject_type, subject_id, subject_employee_id FROM approval_requests WHERE id = ?", [requestId]);
    expect(subject).toMatchObject({ subject_type: "leave_application" });
    expect(Number(subject.subject_id)).toBe(first.applicationId);
  });

  it("refuses a second application for a day that already has leave, leaving no extra rows", async () => {
    const before = Number((await one("SELECT COUNT(*) AS n FROM leave_applications WHERE employment_id = ?", [employee.employmentId])).n);
    await expect(apply({ from: "2030-03-05", to: "2030-03-06" })).rejects.toThrow(/already have leave/);
    expect(Number((await one("SELECT COUNT(*) AS n FROM leave_applications WHERE employment_id = ?", [employee.employmentId])).n)).toBe(before);
  });

  it("counts a holiday inside the range as a day that does not count", async () => {
    await db.execute("INSERT INTO holidays (campus_id, holiday_date, name, holiday_type, is_active) VALUES (?, '2030-04-02', ?, 'SPECIAL', 1)", [CAMPUS, unique("Flow holiday")]);
    const sent = await apply({ from: "2030-04-01", to: "2030-04-03" });
    expect(Number((await application(sent.applicationId)).leave_days)).toBe(2);
    expect((await daysOf(sent.applicationId)).map((d) => [d.d, d.day_kind])).toEqual([["2030-04-01", "LEAVE"], ["2030-04-02", "HOLIDAY"], ["2030-04-03", "LEAVE"]]);
    expect((await application(sent.applicationId)).rule_flags).toContain("ROSTER_MISSING");
  });

  it("debits the ledger once, when the last stage approves, and marks the application APPROVED; a second run debits nothing", async () => {
    const sent = await apply({ from: "2030-05-06", to: "2030-05-06" });
    const requestId = Number((await application(sent.applicationId)).approval_request_id);
    const before = await balance();
    expect(await approveBoth(requestId)).toEqual({ status: "DONE" });
    expect(await application(sent.applicationId)).toMatchObject({ status: "APPROVED" });
    expect(await balance()).toBe(before - 10);
    const debit = await one("SELECT entry_kind, days, leave_application_id FROM leave_balance_entries WHERE leave_application_id = ?", [sent.applicationId]);
    expect(debit).toMatchObject({ entry_kind: "DEBIT" });
    expect(Number(debit.days)).toBe(-1);
    expect(await executionService.run(hr.actor, requestId)).toEqual({ status: "DONE" });
    expect(await balance()).toBe(before - 10);
  });

  it("frees the days when the head rejects, so the same days can be applied for again", async () => {
    const sent = await apply({ from: "2030-06-03", to: "2030-06-03" });
    const requestId = Number((await application(sent.applicationId)).approval_request_id);
    await approvalService.decide(head.actor, await assignment(requestId, head.userId), { outcome: "REJECTED", comment: "Not possible that day" });
    expect(await application(sent.applicationId)).toMatchObject({ status: "REJECTED" });
    expect((await daysOf(sent.applicationId)).every((d) => Number(d.is_active) === 0)).toBe(true);
    await expect(apply({ from: "2030-06-03", to: "2030-06-03" })).resolves.toMatchObject({ applicationNo: expect.stringMatching(/^LV-/) });
  });

  it("lets the applicant withdraw a waiting application, which ends its request and frees the days", async () => {
    const sent = await apply({ from: "2030-07-01", to: "2030-07-01" });
    await leaveApplicationService.withdraw(employee.actor, sent.applicationId);
    expect(await application(sent.applicationId)).toMatchObject({ status: "WITHDRAWN" });
    const requestId = Number((await application(sent.applicationId)).approval_request_id);
    expect((await one("SELECT status FROM approval_requests WHERE id = ?", [requestId])).status).toBe("CANCELLED");
    await expect(apply({ from: "2030-07-01", to: "2030-07-01" })).resolves.toBeTruthy();
  });

  it("cancels an approved leave with reversal rows: the employee before its first day with no reason, HR with a reason; a second cancel is refused", async () => {
    const sent = await apply({ from: "2030-08-05", to: "2030-08-05" });
    await approveBoth(Number((await application(sent.applicationId)).approval_request_id));
    const before = await balance();
    await expect(leaveApplicationService.cancel(employee.actor, sent.applicationId, {})).resolves.toMatchObject({ ok: true, reversed: 1 });
    expect(await application(sent.applicationId)).toMatchObject({ status: "CANCELLED" });
    expect(await balance()).toBe(before + 10);
    const rows = (await db.query("SELECT entry_kind, days FROM leave_balance_entries WHERE leave_application_id = ? ORDER BY id", [sent.applicationId]))[0];
    expect(rows.map((r) => [r.entry_kind, Number(r.days)])).toEqual([["DEBIT", -1], ["REVERSAL", 1]]);
    await expect(leaveApplicationService.cancel(employee.actor, sent.applicationId, {})).rejects.toMatchObject({ code: "CONFLICT" });

    const other = await apply({ from: "2030-08-12", to: "2030-08-12" });
    await approveBoth(Number((await application(other.applicationId)).approval_request_id));
    await expect(leaveApplicationService.cancel(admin, other.applicationId, {})).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(leaveApplicationService.cancel(admin, other.applicationId, { reason: "Called back on duty" })).resolves.toMatchObject({ ok: true });
  });

  it("keeps the days of a waiting application out of the balance: 2.0 days left, one waiting for 2, another for 1 is refused", async () => {
    // Leave exactly 2.0 days available (the ledger balance minus what waiting applications already reserve) with one adjustment, then reserve them.
    const current = await balance();
    const reserved = Math.round(Number((await one("SELECT COALESCE(SUM(d.days), 0) AS total FROM leave_application_days d JOIN leave_applications a ON a.id = d.application_id WHERE d.employment_id = ? AND a.status = 'PENDING' AND d.is_active = 1", [employee.employmentId])).total) * 10);
    await ledger.insertEntry({ campusId: CAMPUS, employmentId: employee.employmentId, leaveTypeId: TYPE, cycleStart: "2030-01-01", entryKind: "ADJUSTMENT", days: 20 + reserved - current, effectiveOn: "2030-09-01", creditKey: null, note: "Test adjustment", createdBy: null });
    await apply({ from: "2030-09-10", to: "2030-09-11" });
    await expect(apply({ from: "2030-09-20", to: "2030-09-20" })).rejects.toThrow(/days of .* left/);
  });
});

describe("a balance that changed after the request was sent", () => {
  it("fails the approved action, shows the application as still pending and debits nothing", async () => {
    await credit(100, "M:flow:2"); // enough again
    const sent = await apply({ from: "2030-10-07", to: "2030-10-07" });
    const requestId = Number((await application(sent.applicationId)).approval_request_id);
    const current = await balance();
    await ledger.insertEntry({ campusId: CAMPUS, employmentId: employee.employmentId, leaveTypeId: TYPE, cycleStart: "2030-01-01", entryKind: "ADJUSTMENT", days: -current, effectiveOn: "2030-10-08", creditKey: null, note: "HR took the days away", createdBy: null });
    const result = await approveBoth(requestId);
    expect(result).toMatchObject({ status: "FAILED" });
    expect(await application(sent.applicationId)).toMatchObject({ status: "PENDING" });
    expect(Number((await one("SELECT COUNT(*) AS n FROM leave_balance_entries WHERE leave_application_id = ?", [sent.applicationId])).n)).toBe(0);

    // The request is approved but the application reads pending: the employee cannot withdraw it, HR (campus-wide cancel right) can close it with a reason.
    await expect(leaveApplicationService.withdraw(employee.actor, sent.applicationId)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(leaveApplicationService.cancel(admin, sent.applicationId, {})).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(leaveApplicationService.cancel(admin, sent.applicationId, { reason: "Balance did not recover" })).resolves.toMatchObject({ ok: true, reversed: 0 });
    expect(await application(sent.applicationId)).toMatchObject({ status: "CANCELLED" });
    expect((await daysOf(sent.applicationId)).every((d) => Number(d.is_active) === 0)).toBe(true);
  });
});

describe("a head applying for their own leave", () => {
  it("skips the head's stage (nobody else can act there) and reaches HR; the head can never approve their own leave", async () => {
    const own = await newEmployee();
    await ledger.insertEntry({ campusId: CAMPUS, employmentId: own.employmentId, leaveTypeId: TYPE, cycleStart: "2030-01-01", entryKind: "CREDIT", days: 120, effectiveOn: "2030-01-01", creditKey: "M:flow:own", note: null, createdBy: null });
    await useWorkflow({ headUserId: own.userId, hrUserId: hr.userId }); // the only named person of stage 1 is the applicant
    const sent = await leaveApplicationService.submit(own.actor, { leaveTypeId: TYPE, from: "2030-11-04", to: "2030-11-04", session: "FULL", reason: "Personal" });
    const requestId = Number((await application(sent.applicationId)).approval_request_id);
    expect((await stages(requestId)).map((s) => s.status)).toEqual(["SKIPPED", "ACTIVE"]);
    expect(await assignment(requestId, hr.userId)).toBeGreaterThan(0);
  });
});
