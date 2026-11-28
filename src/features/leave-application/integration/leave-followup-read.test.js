import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { actorFor } from "../../../../test-support/integration-actor.js";
import { campusId, closePool, createApproverUser, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";
import { nextEmployeeNo } from "../../../../test-support/employees.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

const { approvalService } = await import("@/features/approval/services/approvalService");
const ledger = await import("@/features/leave-balance/repositories/leaveLedgerRepository");
const repo = await import("@/features/leave-application/repositories/leaveApplicationRepository");
const { leaveApplicationService } = await import("@/features/leave-application/services/leaveApplicationService");

// The follow-up read of the Applications list against a real MySQL (migration 0080): the filters (type, month, department, flag), the step an application waits at
// with the people it waits for, and THE definition of "overdue" at its boundaries. One employee of this file only; applications are written by the real service
// (so the approval request and its steps are real) and then the day the step opened is set directly, so each boundary is exact. Applications are in 2030.
let CAMPUS;
let ORG;
let CATEGORY;
let DEPARTMENT;
let DESIGNATION;
let TYPE;
let employee;
let head;
let hr;
let admin; // holds HR.LEAVE.VIEW campus-wide
const workflows = [];
const ALL = Object.freeze({ all: true, organizationIds: [], departmentIds: [], self: false });

// The approval engine counts only people who hold a role at the campus (or are linked to one of its persons), so every login here gets a plain campus role.
async function newUser(label) {
  return createApproverUser(label, CAMPUS);
}

async function newEmployee() {
  const personId = Number((await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Follow-up person")]))[0].insertId);
  const employmentId = Number((await db.execute("INSERT INTO employments (campus_id, person_id, emp_id, started_on) VALUES (?, ?, ?, '2025-01-01')", [CAMPUS, personId, nextEmployeeNo() + 10_000_000_000]))[0].insertId);
  const empNo = nextEmployeeNo();
  const termId = Number((await db.execute("INSERT INTO employees (campus_id, person_id, employment_id, employment_category_id, organization_id, employee_no, term_start, status) VALUES (?, ?, ?, ?, ?, ?, '2025-01-01', 'ACTIVE')", [CAMPUS, personId, employmentId, CATEGORY, ORG, empNo]))[0].insertId);
  await db.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, '2025-01-01')", [termId, ORG, DEPARTMENT, DESIGNATION]);
  const userId = await newUser("it_followup_emp");
  await db.execute("UPDATE users SET person_id = ? WHERE id = ?", [personId, userId]);
  return { employmentId, empNo, personId, userId, actor: { ...(await actorFor(userId, CAMPUS)), personId } };
}

// An organization workflow for the leave kinds: stage 1 "Head" (the named person), stage 2 "HR".
async function useWorkflow({ headUserId, hrUserId }) {
  for (const kind of ["LEAVE", "LEAVE_DIRECTOR"]) {
    const workflowId = Number((await db.execute("INSERT INTO approval_workflows (campus_id, organization_id, document_type, code, name, scope, is_active) VALUES (?, ?, ?, ?, ?, 'ORGANIZATION', 1)", [CAMPUS, ORG, kind, unique("FU").slice(0, 38), unique("Follow-up workflow")]))[0].insertId);
    workflows.push(workflowId);
    const versionId = Number((await db.execute("INSERT INTO approval_workflow_versions (workflow_id, version_no, status, published_at) VALUES (?, 1, 'PUBLISHED', NOW(3))", [workflowId]))[0].insertId);
    const s1 = Number((await db.execute("INSERT INTO approval_workflow_stages (version_id, stage_no, name, stage_type, completion_rule, skip_if_no_approver) VALUES (?, 1, 'Head', 'APPROVAL', 'ANY', 1)", [versionId]))[0].insertId);
    await db.execute("INSERT INTO approval_stage_approvers (stage_id, source, user_id) VALUES (?, 'PERSON', ?)", [s1, headUserId]);
    const s2 = Number((await db.execute("INSERT INTO approval_workflow_stages (version_id, stage_no, name, stage_type, completion_rule) VALUES (?, 2, 'HR', 'APPROVAL', 'ANY')", [versionId]))[0].insertId);
    await db.execute("INSERT INTO approval_stage_approvers (stage_id, source, user_id) VALUES (?, 'PERSON', ?)", [s2, hrUserId]);
  }
}

const apply = (date) => leaveApplicationService.submit(employee.actor, { leaveTypeId: TYPE, from: date, to: date, session: "FULL", reason: "Follow-up test" });
const requestOf = async (applicationId) => Number((await one("SELECT approval_request_id FROM leave_applications WHERE id = ?", [applicationId])).approval_request_id);
const openedAt = (requestId, stageNo, utc) => db.execute("UPDATE approval_request_stages SET opened_at = ? WHERE request_id = ? AND stage_no = ?", [utc, requestId, stageNo]);
const list = (filters = {}) => repo.listApplications({ campusId: CAMPUS, scope: ALL, user: null, filters: { employmentId: employee.employmentId, hodDays: 3, today: "2030-12-01", ...filters }, limit: 50, offset: 0 });
const byDate = (rows) => Object.fromEntries(rows.map((r) => [r.fromDate, r]));
const assignment = async (requestId, userId) => Number((await one("SELECT a.id FROM approval_assignments a JOIN approval_request_stages s ON s.id = a.request_stage_id WHERE s.request_id = ? AND a.user_id = ? AND a.status = 'PENDING'", [requestId, userId])).id);

let A; // opened on 29 Nov (IST): due 1 Dec, not 2 Dec
let B; // opened on 10 Nov: due 13 Nov
let C; // opened 31 Oct 23:30 IST (18:00 UTC): the India day is 31 Oct, so due 1 Nov
let D; // opened 1 Jan 2031 00:00 IST (18:30 UTC on 31 Dec): due 4 Jan 2031
let E; // withdrawn

beforeAll(async () => {
  CAMPUS = await campusId();
  const free = await one("SELECT o.id FROM organizations o WHERE o.campus_id = ? AND NOT EXISTS (SELECT 1 FROM approval_workflows w WHERE w.organization_id = o.id AND w.document_type IN ('LEAVE','LEAVE_DIRECTOR') AND w.is_active = 1) ORDER BY o.id LIMIT 1", [CAMPUS]);
  ORG = Number(free.id);
  CATEGORY = Number((await one("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = 'PERMANENT' ORDER BY id LIMIT 1", [CAMPUS])).id);
  DEPARTMENT = Number((await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("FU").slice(0, 28), unique("Follow-up dept")]))[0].insertId);
  DESIGNATION = Number((await db.execute("INSERT INTO designations (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("FU").slice(0, 28), unique("Follow-up designation")]))[0].insertId);
  TYPE = Number((await db.execute("INSERT INTO leave_types (campus_id, code, name, half_day_allowed, gender_restriction, doctors_only, is_active, year_basis) VALUES (?, ?, ?, 1, 'ANY', 0, 1, 'COMMON_DATE')", [CAMPUS, unique("U").slice(-10), unique("Follow-up type")]))[0].insertId);
  await db.execute("INSERT INTO leave_entitlements (leave_type_id, employment_category_id, days_per_year, credit_mode, min_service_months, max_balance, lapses_at_year_end, excludes_esi) VALUES (?, ?, 12, 'MONTHLY', 0, NULL, 0, 0)", [TYPE, CATEGORY]);
  employee = await newEmployee();
  head = { userId: await newUser("it_followup_head") };
  hr = { userId: await newUser("it_followup_hr") };
  head.actor = await actorFor(head.userId, CAMPUS);
  hr.actor = await actorFor(hr.userId, CAMPUS);
  admin = await actorFor(await createUserWithRole({ roleCode: "ADMIN", campus: CAMPUS }), CAMPUS);
  await useWorkflow({ headUserId: head.userId, hrUserId: hr.userId });
  await ledger.insertEntry({ campusId: CAMPUS, employmentId: employee.employmentId, leaveTypeId: TYPE, cycleStart: "2030-01-01", entryKind: "CREDIT", days: 120, effectiveOn: "2030-01-01", creditKey: "M:followup:1", note: null, createdBy: null });

  A = (await apply("2030-11-04")).applicationId;
  B = (await apply("2030-11-11")).applicationId;
  C = (await apply("2030-10-14")).applicationId;
  D = (await apply("2030-12-16")).applicationId;
  E = (await apply("2030-12-17")).applicationId;
  await openedAt(await requestOf(A), 1, "2030-11-29 06:00:00");
  await openedAt(await requestOf(B), 1, "2030-11-10 06:00:00");
  await openedAt(await requestOf(C), 1, "2030-10-31 18:00:00");
  await openedAt(await requestOf(D), 1, "2030-12-31 18:30:00");
  await leaveApplicationService.withdraw(employee.actor, E);
});
afterAll(async () => {
  for (const id of workflows) await db.execute("UPDATE approval_workflows SET is_active = 0 WHERE id = ?", [id]);
  await closePool();
});

describe("the step an application waits at", () => {
  it("names the step, the day it opened (the India day) and the people it waits for", async () => {
    const rows = byDate(await list());
    expect(rows["2030-11-04"].waiting).toMatchObject({ stageNo: 1, stageName: "Head", held: false, openedOn: "2030-11-29", approverNames: ["it_followup_head"] });
    expect(rows["2030-10-14"].waiting.openedOn).toBe("2030-10-31"); // 18:00 UTC on the 31st is 23:30 India time: still the 31st
    expect(rows["2030-12-16"].waiting.openedOn).toBe("2031-01-01"); // 18:30 UTC on 31 Dec is midnight India time: already 1 Jan
  });

  it("a withdrawn application has no step; a step that is HELD (nobody found) is shown as held with nobody to ask", async () => {
    expect(byDate(await list())["2030-12-17"].waiting).toBeNull();
    const requestId = await requestOf(B);
    await db.execute("UPDATE approval_request_stages SET status = 'HELD' WHERE request_id = ? AND stage_no = 1", [requestId]);
    expect(byDate(await list())["2030-11-11"].waiting).toMatchObject({ stageNo: 1, held: true, approverNames: [] });
    await db.execute("UPDATE approval_request_stages SET status = 'ACTIVE' WHERE request_id = ? AND stage_no = 1", [requestId]);
  });

  it("moves to HR's step with HR's name once the head approves", async () => {
    const date = "2030-09-02";
    const id = (await apply(date)).applicationId;
    const requestId = await requestOf(id);
    await approvalService.decide(head.actor, await assignment(requestId, head.userId), { outcome: "APPROVED" });
    expect(byDate(await list())[date].waiting).toMatchObject({ stageNo: 2, stageName: "HR", approverNames: ["it_followup_hr"] });
    await openedAt(requestId, 2, "2030-12-20 06:00:00"); // a fixed day, so the overdue ordering below does not depend on today
  });
});

describe("the due day and 'overdue'", () => {
  it("is the earlier of (opened + 3 days) and the 1st of the next month: opened 29 Nov is due 1 Dec; opened 10 Nov, 13 Nov; opened 31 Oct (India), 1 Nov; opened 1 Jan, 4 Jan", async () => {
    const rows = byDate(await list());
    expect(rows["2030-11-04"].waiting.dueOn).toBe("2030-12-01");
    expect(rows["2030-11-11"].waiting.dueOn).toBe("2030-11-13");
    expect(rows["2030-10-14"].waiting.dueOn).toBe("2030-11-01");
    expect(rows["2030-12-16"].waiting.dueOn).toBe("2031-01-04");
  });

  it("is overdue from the day AFTER the due day: due 1 Dec is not overdue on 1 Dec and is on 2 Dec", async () => {
    const onDue = (await list({ overdue: true, today: "2030-12-01" })).map((r) => r.fromDate);
    expect(onDue).toContain("2030-11-11");
    expect(onDue).toContain("2030-10-14");
    expect(onDue).not.toContain("2030-11-04");
    expect(onDue).not.toContain("2030-12-16");
    const dayAfter = (await list({ overdue: true, today: "2030-12-02" })).map((r) => r.fromDate);
    expect(dayAfter).toContain("2030-11-04");
  });

  it("lists the longest overdue first, and never lists a withdrawn application", async () => {
    const order = (await list({ overdue: true, today: "2031-02-01" })).map((r) => r.fromDate);
    expect(order.slice(0, 3)).toEqual(["2030-10-14", "2030-11-11", "2030-11-04"]); // due 1 Nov, 13 Nov, 1 Dec
    expect(order).not.toContain("2030-12-17");
  });

  it("the policy's number changes the due day: 5 days opened on 10 Nov is due 15 Nov", async () => {
    expect(byDate(await list({ hodDays: 5 }))["2030-11-11"].waiting.dueOn).toBe("2030-11-15");
  });

  it("the count agrees with the page", async () => {
    const filters = { employmentId: employee.employmentId, hodDays: 3, today: "2030-12-02", overdue: true };
    const rows = await list({ overdue: true, today: "2030-12-02" });
    expect(await repo.countApplications({ campusId: CAMPUS, scope: ALL, user: null, filters })).toBe(rows.length);
  });
});

describe("the waiting filter", () => {
  it("lists only the applications whose request is waiting at a step, and the count agrees with the page", async () => {
    const filters = { employmentId: employee.employmentId, hodDays: 3, today: "2030-12-01", waiting: true };
    const rows = await repo.listApplications({ campusId: CAMPUS, scope: ALL, user: null, filters, limit: 50, offset: 0 });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.waiting)).toBe(true);
    expect(rows.map((r) => r.fromDate)).not.toContain("2030-12-17"); // withdrawn: no step
    expect(await repo.countApplications({ campusId: CAMPUS, scope: ALL, user: null, filters })).toBe(rows.length);
  });
});

describe("the other filters", () => {
  const dates = async (filters) => (await list({ year: 2030, ...filters })).map((r) => r.fromDate).sort();

  it("month: only the applications whose first day is in that month of the year", async () => {
    expect(await dates({ month: 11 })).toEqual(["2030-11-04", "2030-11-11"]);
    expect(await dates({ month: 10 })).toEqual(["2030-10-14"]);
    expect(await dates({ month: 2 })).toEqual([]);
  });

  it("leave type: this type finds them, another type finds none", async () => {
    expect((await dates({ leaveTypeId: TYPE })).length).toBeGreaterThanOrEqual(5);
    expect(await dates({ leaveTypeId: TYPE + 100000 })).toEqual([]);
  });

  it("department: the employee's department finds them, another one finds none, an empty list finds none", async () => {
    expect((await dates({ departmentIds: [DEPARTMENT] })).length).toBeGreaterThanOrEqual(5);
    expect(await dates({ departmentIds: [DEPARTMENT + 100000] })).toEqual([]);
    expect(await dates({ departmentIds: [] })).toEqual([]);
  });

  it("flag: 'not rostered' is on every application here (no roster is published); 'late' is on none", async () => {
    expect((await dates({ flag: "ROSTER_MISSING" })).length).toBeGreaterThanOrEqual(5);
    expect(await dates({ flag: "LATE" })).toEqual([]);
  });
});

describe("Remind", () => {
  const notes = async (applicationId) => (await db.query("SELECT user_id, title, body, href FROM notifications WHERE kind = 'LEAVE_REMINDER' AND source_module = 'leave_application' AND source_id = ?", [applicationId]))[0];

  it("refuses a reminder before the application is overdue (the step must be past its due day by today's real date)", async () => {
    await expect(leaveApplicationService.remind(admin, D)).rejects.toThrow(/not overdue yet/); // opened on a day in the future of this run: due later
    expect(await notes(D)).toHaveLength(0);
  });

  it("writes one note to the person the step waits for, with no reason in it, and refuses a second one the same day", async () => {
    await openedAt(await requestOf(B), 1, "2020-01-06 06:00:00"); // long ago: due 9 Jan 2020, overdue today
    await expect(leaveApplicationService.remind(admin, B)).resolves.toEqual({ reminded: 1 });
    const written = await notes(B);
    expect(written).toHaveLength(1);
    expect(Number(written[0].user_id)).toBe(head.userId);
    expect(written[0].href).toBe(`/approvals/${await requestOf(B)}`);
    expect(written[0].body).toContain(`Emp No ${employee.empNo}`);
    expect(`${written[0].title} ${written[0].body}`).not.toContain("Follow-up test"); // the reason is never in the note
    const audit = await one("SELECT COUNT(*) AS n FROM audit_events WHERE entity_type = 'leave_applications' AND entity_id = ? AND event_type = 'LEAVE_REMINDED'", [B]);
    expect(Number(audit.n)).toBe(1);
    await expect(leaveApplicationService.remind(admin, B)).rejects.toThrow(/Already reminded today/);
    expect(await notes(B)).toHaveLength(1);
  });

  it("refuses an application that is withdrawn, and a step that is held with nobody to ask; writes nothing", async () => {
    await expect(leaveApplicationService.remind(admin, E)).rejects.toThrow(/Nothing is waiting/);
    const requestId = await requestOf(C);
    await openedAt(requestId, 1, "2020-01-06 06:00:00");
    await db.execute("UPDATE approval_request_stages SET status = 'HELD' WHERE request_id = ? AND stage_no = 1", [requestId]);
    await db.execute("UPDATE approval_assignments a JOIN approval_request_stages s ON s.id = a.request_stage_id SET a.status = 'CANCELLED' WHERE s.request_id = ? AND s.stage_no = 1", [requestId]);
    await expect(leaveApplicationService.remind(admin, C)).rejects.toThrow(/Nobody is assigned/);
    expect(await notes(E)).toHaveLength(0);
    expect(await notes(C)).toHaveLength(0);
  });

  it("is not available to someone without the view right: 'not found', nothing written", async () => {
    await expect(leaveApplicationService.remind(employee.actor, D)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await notes(D)).toHaveLength(0);
  });
});
