import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { actorFor } from "../../../../test-support/integration-actor.js";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

const { approvalService } = await import("@/features/approval/services/approvalService");
const { executionService } = await import("@/features/approval/services/executionService");
const { probationService } = await import("@/features/employee/services/probationService");
const probationRepository = await import("@/features/employee/repositories/probationRepository");
const { addDays, campusToday } = await import("@/features/employee/rules/termRules");

// Probation confirmation through the approval workflow, against a real MySQL: the "Approval required" switch, "no workflow created", the request
// that only carries dates, the approver's confirmation date, the approver's extension (and its rollback), and the approved action.
const KIND = "PROBATION_CONFIRMATION";
const SWITCH_KEY = "approval.required.PROBATION_CONFIRMATION";
const today = campusToday();

let CAMPUS;
let org;
let requester; // SUPER_ADMIN: sends the requests
let approver; // the PERSON approver of the workflow's one stage
let nobody;
let workflowId;
const staff = [];

async function newEmployee(label, { endsOn = addDays(today, 5) } = {}) {
  const personId = (await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique(label)]))[0].insertId;
  const employeeId = await createTestEmployee({ campusId: CAMPUS, personId, organizationId: org, joinedOn: addDays(today, -170) });
  await db.execute("INSERT INTO employee_probations (employee_id, started_on, base_days) VALUES (?, DATE_SUB(?, INTERVAL 179 DAY), 180)", [employeeId, endsOn]);
  staff.push(employeeId);
  return employeeId;
}
const probationOf = (employeeId) =>
  one("SELECT DATE_FORMAT(started_on, '%Y-%m-%d') AS started_on, DATE_FORMAT(ends_on, '%Y-%m-%d') AS ends_on, extension_days, DATE_FORMAT(confirmed_on, '%Y-%m-%d') AS confirmed_on FROM employee_probations WHERE employee_id = ?", [employeeId]);
const requestOf = (requestId) => one("SELECT status, payload FROM approval_requests WHERE id = ?", [requestId]);
const assignmentOf = async (requestId, userId) =>
  Number((await one("SELECT a.id FROM approval_assignments a JOIN approval_request_stages s ON s.id = a.request_stage_id WHERE s.request_id = ? AND a.user_id = ?", [requestId, userId])).id);
const send = async (employeeId) => {
  const snapshot = await probationService.snapshotForRequest(requester, employeeId);
  const submitted = await approvalService.submit(requester, { documentType: KIND, subjectId: employeeId, payload: snapshot });
  return { ...submitted, snapshot, assignmentId: submitted.requestId ? await assignmentOf(submitted.requestId, approver.id) : null };
};
// The same two steps the action runs: the decision and, for an extension, the probation change in ONE transaction.
const extendOnRequest = (assignmentId, extension) =>
  approvalService.decide(approver, assignmentId, { outcome: "RETURNED", comment: "Probation extended" }, async (conn, request) => {
    await probationService.extendByApprover(conn, approver, { employeeId: Number(request.subject_id), ...extension });
  });

beforeAll(async () => {
  CAMPUS = await campusId();
  const free = await one("SELECT o.id FROM organizations o WHERE o.campus_id = ? AND NOT EXISTS (SELECT 1 FROM approval_workflows w WHERE w.organization_id = o.id AND w.document_type = ? AND w.is_active = 1) ORDER BY o.id LIMIT 1", [CAMPUS, KIND]);
  org = Number(free.id);
  requester = await actorFor(await createUserWithRole({ roleCode: "SUPER_ADMIN", campus: CAMPUS }), CAMPUS);
  approver = await actorFor(await createUserWithRole({ roleCode: "ADMIN", campus: CAMPUS }), CAMPUS);
  nobody = await actorFor((await db.execute("INSERT INTO users (username, display_name, password_hash, status) VALUES (?, 'None', 'x', 'ACTIVE')", [unique("it_none").toLowerCase()]))[0].insertId, CAMPUS);
  await db.execute("DELETE FROM app_settings WHERE setting_key = ?", [SWITCH_KEY]);
});
afterAll(async () => {
  if (workflowId) await db.execute("UPDATE approval_workflows SET is_active = 0 WHERE id = ?", [workflowId]); // leave nothing in force for the other files
  await db.execute("DELETE FROM app_settings WHERE setting_key = ?", [SWITCH_KEY]);
  await closePool();
});

async function createWorkflow() {
  const [workflow] = await db.execute("INSERT INTO approval_workflows (campus_id, organization_id, document_type, code, name, scope, is_active) VALUES (?, ?, ?, ?, ?, 'ORGANIZATION', 1)", [CAMPUS, org, KIND, unique("PROB").slice(0, 38), unique("Probation workflow")]);
  workflowId = Number(workflow.insertId);
  const [version] = await db.execute("INSERT INTO approval_workflow_versions (workflow_id, version_no, status, published_at) VALUES (?, 1, 'PUBLISHED', NOW(3))", [workflowId]);
  const [stage] = await db.execute("INSERT INTO approval_workflow_stages (version_id, stage_no, name, stage_type, completion_rule) VALUES (?, 1, 'Director approval', 'APPROVAL', 'ANY')", [version.insertId]);
  await db.execute("INSERT INTO approval_stage_approvers (stage_id, source, user_id) VALUES (?, 'PERSON', ?)", [stage.insertId, approver.id]);
}

describe("the Approval required switch", () => {
  it("is on until an administrator switches it off, and every change is audited", async () => {
    expect(await approvalService.isRequired(KIND)).toBe(true);
    expect((await approvalService.approvalSwitches(requester)).find((k) => k.code === KIND)).toMatchObject({ switchable: true, required: true });
    await approvalService.setApprovalRequired(requester, KIND, false);
    expect((await one("SELECT setting_value AS v FROM app_settings WHERE setting_key = ?", [SWITCH_KEY])).v).toBe("0");
    expect(await approvalService.isRequired(KIND)).toBe(false);
    await approvalService.setApprovalRequired(requester, KIND, true);
    expect(await approvalService.isRequired(KIND)).toBe(true);
    const audited = await one("SELECT COUNT(*) AS n FROM audit_events WHERE entity_type = 'app_settings' AND event_type = 'SETTINGS_UPDATED' AND summary LIKE '%Probation confirmation%'");
    expect(Number(audited.n)).toBeGreaterThanOrEqual(2);
  });

  it("is refused for a person without the workflow Edit right, and for a kind that has no switch", async () => {
    await expect(approvalService.setApprovalRequired(nobody, KIND, false)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(approvalService.setApprovalRequired(requester, "EMPLOYEE_PROFILE", false)).rejects.toThrow(/cannot skip approval/);
    expect(await approvalService.isRequired(KIND)).toBe(true);
  });
});

describe("sending for approval", () => {
  it("refuses with 'No workflow created' when approval is required and no workflow matches, and creates no request", async () => {
    const employeeId = await newEmployee("NoWorkflow");
    await expect(approvalService.submit(requester, { documentType: KIND, subjectId: employeeId, payload: await probationService.snapshotForRequest(requester, employeeId) })).rejects.toThrow(/No workflow created for Probation confirmation/);
    expect(await one("SELECT id FROM approval_requests WHERE document_type = ? AND subject_id = ?", [KIND, employeeId])).toBeNull();
  });

  it("goes direct (no request) when approval is switched off, even when a workflow exists later", async () => {
    const employeeId = await newEmployee("Off");
    await approvalService.setApprovalRequired(requester, KIND, false);
    try {
      expect(await approvalService.submit(requester, { documentType: KIND, subjectId: employeeId, payload: null })).toEqual({ direct: true });
    } finally {
      await approvalService.setApprovalRequired(requester, KIND, true);
    }
  });

  it("sends a request that carries the probation's start date, end date and extension, once per employee", async () => {
    await createWorkflow();
    const employeeId = await newEmployee("Sent", { endsOn: addDays(today, 7) });
    const sent = await send(employeeId);
    expect(sent.requestNo).toBeGreaterThan(0);
    expect(sent.snapshot).toEqual({ startedOn: addDays(addDays(today, 7), -179), endsOn: addDays(today, 7), extensionDays: 0 });
    const request = await requestOf(sent.requestId);
    expect(request.status).toBe("PENDING");
    expect(request.payload).toMatchObject(sent.snapshot);
    expect(request.payload.confirmedOn).toBeUndefined(); // the sender never chooses the date
    const open = await approvalService.openRequestsFor(requester, KIND, [employeeId]);
    expect(open.get(employeeId)).toMatchObject({ requestId: sent.requestId, requestNo: sent.requestNo });
    await expect(approvalService.submit(requester, { documentType: KIND, subjectId: employeeId, payload: sent.snapshot })).rejects.toThrow(/already waiting for approval/);
  });

  it("shows the approver the probation on the request", async () => {
    const employeeId = await newEmployee("Shown", { endsOn: addDays(today, 2) });
    const sent = await send(employeeId);
    const request = await approvalService.get(approver, sent.requestId);
    expect(request.mine).toContain(sent.assignmentId);
    const probation = await probationService.forApprover(request); // no probation right needed: the assignment is the authority
    expect(probation).toMatchObject({ endsOn: addDays(today, 2), confirmedOn: null, status: "IN_PROGRESS" });
  });
});

describe("the approver confirms", () => {
  it("on the date they choose: kept on the request, and the approved action confirms the employee on it", async () => {
    const employeeId = await newEmployee("Chosen", { endsOn: addDays(today, 5) });
    const sent = await send(employeeId);
    const chosen = addDays(today, 9);
    const decided = await approvalService.decide(approver, sent.assignmentId, { outcome: "APPROVED", fields: { confirmedOn: chosen } });
    expect(decided).toMatchObject({ status: "APPROVED" });
    expect((await requestOf(sent.requestId)).payload).toMatchObject({ confirmedOn: chosen, endsOn: addDays(today, 5) });
    expect(await executionService.run(approver, sent.requestId)).toEqual({ status: "DONE" });
    expect((await probationOf(employeeId)).confirmed_on).toBe(chosen);
  });

  it("on the probation end date when the approver sets no date", async () => {
    const employeeId = await newEmployee("Default", { endsOn: addDays(today, 6) });
    const sent = await send(employeeId);
    await approvalService.decide(approver, sent.assignmentId, { outcome: "APPROVED" });
    expect(await executionService.run(approver, sent.requestId)).toEqual({ status: "DONE" });
    expect((await probationOf(employeeId)).confirmed_on).toBe(addDays(today, 6));
  });

  it("refuses a date before the probation started, a made-up date and an unknown field, and leaves the request waiting", async () => {
    const employeeId = await newEmployee("BadDate", { endsOn: addDays(today, 4) });
    const sent = await send(employeeId);
    const started = sent.snapshot.startedOn;
    await expect(approvalService.decide(approver, sent.assignmentId, { outcome: "APPROVED", fields: { confirmedOn: addDays(started, -1) } })).rejects.toThrow(/before the probation started/);
    await expect(approvalService.decide(approver, sent.assignmentId, { outcome: "APPROVED", fields: { confirmedOn: "2026-02-31" } })).rejects.toThrow(/real date/);
    await expect(approvalService.decide(approver, sent.assignmentId, { outcome: "APPROVED", fields: { salary: "1" } })).rejects.toThrow(/cannot be set/);
    await expect(approvalService.decide(approver, sent.assignmentId, { outcome: "RETURNED", comment: "no", fields: { confirmedOn: today } })).rejects.toThrow(/only taken with an approval/);
    expect((await requestOf(sent.requestId)).status).toBe("PENDING");
    expect((await probationOf(employeeId)).confirmed_on).toBeNull();
  });

  it("only the person assigned can decide", async () => {
    const employeeId = await newEmployee("Stranger", { endsOn: addDays(today, 4) });
    const sent = await send(employeeId);
    await expect(approvalService.decide(requester, sent.assignmentId, { outcome: "APPROVED" })).rejects.toMatchObject({ code: "APPROVAL_REQUEST_NOT_FOUND" });
    expect((await requestOf(sent.requestId)).status).toBe("PENDING");
  });
});

describe("the approver extends instead", () => {
  it("extends the probation and returns the request in one step: the end date moves and nothing waits", async () => {
    const employeeId = await newEmployee("Extended", { endsOn: addDays(today, 3) });
    const sent = await send(employeeId);
    const result = await extendOnRequest(sent.assignmentId, { days: 30, reasonCode: "TRAINING_PENDING", note: "kept with the probation" });
    expect(result).toMatchObject({ status: "RETURNED", executionId: null });
    expect((await requestOf(sent.requestId)).status).toBe("RETURNED");
    expect(await probationOf(employeeId)).toMatchObject({ extension_days: 30, ends_on: addDays(today, 33), confirmed_on: null });
    expect((await probationRepository.getProbation(employeeId)).extension_note).toBe("kept with the probation");
    const audited = await one("SELECT old_values, new_values FROM audit_events WHERE entity_type = 'employee_probations' AND entity_id = ? ORDER BY id DESC LIMIT 1", [employeeId]);
    expect(JSON.stringify(audited)).toContain("TRAINING_PENDING");
    expect(JSON.stringify(audited)).not.toContain("kept with the probation"); // the note never enters the audit trail
    // the sender can send it again once the extended probation ends
    expect((await approvalService.openRequestsFor(requester, KIND, [employeeId])).size).toBe(0);
  });

  it("changes NOTHING when the extension is over the policy limit: the request stays waiting", async () => {
    const employeeId = await newEmployee("TooLong", { endsOn: addDays(today, 3) });
    const sent = await send(employeeId);
    await expect(extendOnRequest(sent.assignmentId, { days: 61, reasonCode: "OTHER", note: null })).rejects.toThrow(/at most 60 days/);
    expect((await requestOf(sent.requestId)).status).toBe("PENDING");
    expect(await probationOf(employeeId)).toMatchObject({ extension_days: 0, ends_on: addDays(today, 3) });
    const assignment = await one("SELECT status FROM approval_assignments WHERE id = ?", [sent.assignmentId]);
    expect(assignment.status).toBe("PENDING"); // the decision was rolled back with the failed extension
  });

  it("refuses to extend a probation that was confirmed meanwhile, and leaves the request as it was", async () => {
    const employeeId = await newEmployee("Meanwhile", { endsOn: addDays(today, 3) });
    const sent = await send(employeeId);
    await probationRepository.setConfirmed(employeeId, today, null);
    await expect(extendOnRequest(sent.assignmentId, { days: 10, reasonCode: "OTHER", note: null })).rejects.toThrow(/confirmed on/);
    expect((await requestOf(sent.requestId)).status).toBe("PENDING");
  });
});
