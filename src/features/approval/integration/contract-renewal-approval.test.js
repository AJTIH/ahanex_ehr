import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { withTransaction } from "@/lib/db/transaction";
import { actorFor } from "../../../../test-support/integration-actor.js";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));
vi.mock("@/features/hr-policy/services/hrPolicyService", () => ({
  hrPolicyService: { getPolicy: vi.fn(async () => ({ reengageMaxGapDays: 30, probationDays: 180, probationExtensionMaxDays: 60, probationTotalMaxDays: 240, renewalReviewDays: 60, joiningBackdateMaxDays: 30, joiningFutureMaxDays: 30 })) },
}));

const { approvalService } = await import("@/features/approval/services/approvalService");
const { executionService } = await import("@/features/approval/services/executionService");
const { employeeService } = await import("@/features/employee/services/employeeService");
const { employmentService } = await import("@/features/employee/services/employmentService");
const { addDays, campusToday } = await import("@/features/employee/rules/termRules");

// Contract renewal through the approval workflow, against a real MySQL: the "Approval required" switch of Contract renewal, "No workflow created", the
// request that carries what is proposed (renew / convert / close), and what the approved action does to the term.
const KIND = "CONTRACT_RENEWAL";
const SWITCH_KEY = "approval.required.CONTRACT_RENEWAL";
const today = campusToday();

let CAMPUS;
let placement;
let contractCategory;
let permanentCategory;
let requester;
let approver;
let workflowId;

const newContract = async (label) => {
  const personId = (await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique(label)]))[0].insertId;
  const made = await withTransaction((conn) =>
    employmentService.engage(conn, { id: null, activeCampusId: CAMPUS }, { personId, categoryId: contractCategory, startedOn: addDays(today, -300), staffGroupId: null, ...placement }),
  );
  return { employeeId: Number(made.employeeId), personId: Number(personId) };
};
const termOf = (employeeId) =>
  one("SELECT id, status, employee_no, DATE_FORMAT(term_end, '%Y-%m-%d') AS term_end, DATE_FORMAT(left_on, '%Y-%m-%d') AS left_on, closed_reason, employment_category_id, previous_employee_id FROM employees WHERE id = ?", [employeeId]);
const requestOf = (requestId) => one("SELECT status, payload FROM approval_requests WHERE id = ?", [requestId]);
const assignmentOf = async (requestId) =>
  Number((await one("SELECT a.id FROM approval_assignments a JOIN approval_request_stages s ON s.id = a.request_stage_id WHERE s.request_id = ? AND a.user_id = ?", [requestId, approver.id])).id);

// What the Send for approval button does: build what the request carries, then submit it.
async function send(employeeId, input) {
  const payload = await employeeService.renewalRequestPayload(requester, employeeId, input);
  const submitted = await approvalService.submit(requester, { documentType: KIND, subjectId: employeeId, payload });
  return { ...submitted, payload, assignmentId: submitted.requestId ? await assignmentOf(submitted.requestId) : null };
}
const approve = async (sent) => {
  const decided = await approvalService.decide(approver, sent.assignmentId, { outcome: "APPROVED" });
  expect(decided.status).toBe("APPROVED");
  return executionService.run(approver, sent.requestId);
};

beforeAll(async () => {
  CAMPUS = await campusId();
  // An organization (with a department and a designation) that has no active workflow for this kind yet, so the "no workflow" case is real.
  const free = await one(
    `SELECT d.id AS dept, d.organization_id AS org FROM departments d JOIN organizations o ON o.id = d.organization_id
      WHERE o.campus_id = ? AND d.is_active = 1 AND EXISTS (SELECT 1 FROM designations g WHERE g.organization_id = o.id AND g.is_active = 1)
        AND NOT EXISTS (SELECT 1 FROM approval_workflows w WHERE w.organization_id = o.id AND w.document_type = ? AND w.is_active = 1)
      ORDER BY d.id LIMIT 1`,
    [CAMPUS, KIND],
  );
  const org = Number(free.org);
  const desg = Number((await one("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [org])).id);
  placement = { organizationId: org, departmentId: Number(free.dept), designationId: desg };
  contractCategory = Number((await one("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = 'CONTRACT' AND is_active = 1 ORDER BY id LIMIT 1", [CAMPUS])).id);
  permanentCategory = Number((await one("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = 'PERMANENT' AND is_active = 1 ORDER BY id LIMIT 1", [CAMPUS])).id);
  requester = await actorFor(await createUserWithRole({ roleCode: "SUPER_ADMIN", campus: CAMPUS }), CAMPUS);
  approver = await actorFor(await createUserWithRole({ roleCode: "ADMIN", campus: CAMPUS }), CAMPUS);
  await db.execute("DELETE FROM app_settings WHERE setting_key = ?", [SWITCH_KEY]);
});
afterAll(async () => {
  if (workflowId) await db.execute("UPDATE approval_workflows SET is_active = 0 WHERE id = ?", [workflowId]); // leave nothing in force for the other files
  await db.execute("DELETE FROM app_settings WHERE setting_key = ?", [SWITCH_KEY]);
  await closePool();
});

async function createWorkflow() {
  const [workflow] = await db.execute("INSERT INTO approval_workflows (campus_id, organization_id, document_type, code, name, scope, is_active) VALUES (?, ?, ?, ?, ?, 'ORGANIZATION', 1)", [CAMPUS, placement.organizationId, KIND, unique("RENEW").slice(0, 38), unique("Renewal workflow")]);
  workflowId = Number(workflow.insertId);
  const [version] = await db.execute("INSERT INTO approval_workflow_versions (workflow_id, version_no, status, published_at) VALUES (?, 1, 'PUBLISHED', NOW(3))", [workflowId]);
  const [stage] = await db.execute("INSERT INTO approval_workflow_stages (version_id, stage_no, name, stage_type, completion_rule) VALUES (?, 1, 'Director approval', 'APPROVAL', 'ANY')", [version.insertId]);
  await db.execute("INSERT INTO approval_stage_approvers (stage_id, source, user_id) VALUES (?, 'PERSON', ?)", [stage.insertId, approver.id]);
}

describe("the Approval required switch of Contract renewal", () => {
  it("is on until an administrator switches it off, is its own switch, and every change is audited", async () => {
    expect(await approvalService.isRequired(KIND)).toBe(true);
    expect((await approvalService.approvalSwitches(requester)).find((k) => k.code === KIND)).toMatchObject({ switchable: true, required: true });
    await approvalService.setApprovalRequired(requester, KIND, false);
    expect((await one("SELECT setting_value AS v FROM app_settings WHERE setting_key = ?", [SWITCH_KEY])).v).toBe("0");
    expect(await approvalService.isRequired(KIND)).toBe(false);
    expect(await approvalService.isRequired("PROBATION_CONFIRMATION")).toBe(true); // the probation switch is separate
    await approvalService.setApprovalRequired(requester, KIND, true);
    expect(await approvalService.isRequired(KIND)).toBe(true);
    const audited = await one("SELECT COUNT(*) AS n FROM audit_events WHERE entity_type = 'app_settings' AND event_type = 'SETTINGS_UPDATED' AND summary LIKE '%Contract renewal%'");
    expect(Number(audited.n)).toBeGreaterThanOrEqual(2);
  });
});

describe("sending a renewal, a conversion or a closure", () => {
  it("is refused with 'No workflow created' when approval is required and no workflow matches, and nothing is sent or done", async () => {
    const { employeeId } = await newContract("NoWorkflow");
    for (const input of [{ action: "CLOSE" }, { action: "RENEW", categoryId: contractCategory, termStart: addDays(today, 70) }]) {
      await expect(send(employeeId, input)).rejects.toThrow(/No workflow created for Contract renewal/);
    }
    expect(await one("SELECT id FROM approval_requests WHERE document_type = ? AND subject_id = ?", [KIND, employeeId])).toBeNull();
    expect((await termOf(employeeId)).status).toBe("ACTIVE");
  });

  it("is done directly when approval is switched off: a closure ends the employment, a renewal issues the next term", async () => {
    await approvalService.setApprovalRequired(requester, KIND, false);
    try {
      const closing = await newContract("DirectClose");
      expect((await send(closing.employeeId, { action: "CLOSE" })).direct).toBe(true);
      await employeeService.closeContract(requester, closing.employeeId);
      expect(await termOf(closing.employeeId)).toMatchObject({ status: "LEFT" });

      const renewing = await newContract("DirectRenew");
      const before = await termOf(renewing.employeeId);
      const input = { action: "RENEW", categoryId: contractCategory, termStart: addDays(before.term_end, 1) };
      expect((await send(renewing.employeeId, input)).direct).toBe(true);
      await employeeService.issueNextTerm(requester, renewing.employeeId, input);
      expect((await termOf(renewing.employeeId)).status).toBe("CLOSED");
    } finally {
      await approvalService.setApprovalRequired(requester, KIND, true);
    }
  });

  it("refuses a closure of a term that has no contract (a permanent term), a term that is no longer current, and a made-up condition", async () => {
    const { employeeId } = await newContract("Permanent");
    const converted = await withTransaction((conn) => employmentService.issueNextTerm(conn, { id: null, activeCampusId: CAMPUS }, { employeeId, action: "CONVERT", categoryId: permanentCategory, termStart: addDays(today, -10) }));
    await expect(employeeService.renewalRequestPayload(requester, converted.employeeId, { action: "CLOSE" })).rejects.toThrow(/no contract to close/);
    await expect(employeeService.renewalRequestPayload(requester, employeeId, { action: "CLOSE" })).rejects.toThrow(/current term/); // the old, closed term
    await expect(employeeService.renewalRequestPayload(requester, converted.employeeId, { action: "EXTEND" })).rejects.toBeTruthy();
  });
});

describe("with a workflow", () => {
  beforeAll(createWorkflow);

  it("sends a request that carries what is proposed, once per employee, and the approver can read it", async () => {
    const { employeeId } = await newContract("Carries");
    const term = await termOf(employeeId);
    const input = { action: "RENEW", categoryId: contractCategory, termStart: addDays(term.term_end, 1) };
    const sent = await send(employeeId, input);
    expect(sent.requestNo).toBeGreaterThan(0);
    const request = await requestOf(sent.requestId);
    expect(request.status).toBe("PENDING");
    expect(request.payload).toMatchObject({ action: "RENEW", categoryId: contractCategory, categoryName: expect.any(String), termStart: input.termStart, termEnd: term.term_end, stage: "CONTRACT" });
    const seen = await approvalService.get(approver, sent.requestId);
    expect(seen.payload).toMatchObject({ action: "RENEW", termEnd: term.term_end });
    expect((await approvalService.openRequestsFor(requester, KIND, [employeeId])).get(employeeId)).toMatchObject({ requestNo: sent.requestNo });
    await expect(send(employeeId, input)).rejects.toThrow(/already waiting for approval/);
    expect((await termOf(employeeId)).status).toBe("ACTIVE"); // nothing happens until it is approved
  });

  it("renew: on approval the term closes and the next term starts with a new Emp No in the chosen category", async () => {
    const { employeeId } = await newContract("Renew");
    const before = await termOf(employeeId);
    const sent = await send(employeeId, { action: "RENEW", categoryId: contractCategory, termStart: addDays(before.term_end, 1) });
    expect(await approve(sent)).toEqual({ status: "DONE" });
    expect(await termOf(employeeId)).toMatchObject({ status: "CLOSED", closed_reason: "RENEWED" });
    const next = await one("SELECT id, employee_no, employment_category_id, status FROM employees WHERE previous_employee_id = ?", [employeeId]);
    expect(next).toMatchObject({ employment_category_id: contractCategory, status: "ACTIVE" });
    expect(Number(next.employee_no)).not.toBe(Number(before.employee_no));
  });

  it("convert: on approval the next term is Permanent", async () => {
    const { employeeId } = await newContract("Convert");
    const before = await termOf(employeeId);
    const sent = await send(employeeId, { action: "CONVERT", categoryId: permanentCategory, termStart: addDays(before.term_end, 1) });
    expect(await approve(sent)).toEqual({ status: "DONE" });
    expect(await termOf(employeeId)).toMatchObject({ status: "CLOSED", closed_reason: "CONVERTED" });
    const next = await one("SELECT id, employment_category_id FROM employees WHERE previous_employee_id = ?", [employeeId]);
    expect(Number(next.employment_category_id)).toBe(permanentCategory);
    expect(await one("SELECT id FROM employee_probations WHERE employee_id = ?", [next.id])).toBeNull(); // a conversion serves no new probation
  });

  it("close: on approval the employment ends on the term's end day, contract completed, with no next term", async () => {
    const { employeeId } = await newContract("Close");
    const before = await termOf(employeeId);
    const sent = await send(employeeId, { action: "CLOSE" });
    expect(sent.payload).toMatchObject({ action: "CLOSE", leftOn: before.term_end });
    expect((await termOf(employeeId)).status).toBe("ACTIVE"); // not until it is approved
    expect(await approve(sent)).toEqual({ status: "DONE" });
    expect(await termOf(employeeId)).toMatchObject({ status: "LEFT", left_on: before.term_end });
    const employment = await one("SELECT end_reason, DATE_FORMAT(ended_on, '%Y-%m-%d') AS ended_on FROM employments WHERE id = (SELECT employment_id FROM employees WHERE id = ?)", [employeeId]);
    expect(employment).toEqual({ end_reason: "COMPLETED", ended_on: before.term_end });
    expect(await one("SELECT id FROM employees WHERE previous_employee_id = ?", [employeeId])).toBeNull();
  });

  it("a rejection leaves the term exactly as it was", async () => {
    const { employeeId } = await newContract("Rejected");
    const before = await termOf(employeeId);
    const sent = await send(employeeId, { action: "CLOSE" });
    await approvalService.decide(approver, sent.assignmentId, { outcome: "REJECTED", comment: "Not now" });
    expect((await requestOf(sent.requestId)).status).toBe("REJECTED");
    expect(await termOf(employeeId)).toEqual(before);
    // and it can be sent again afterwards
    expect((await send(employeeId, { action: "CLOSE" })).requestNo).toBeGreaterThan(0);
  });

  it("an approved closure that can no longer be done is recorded as failed, with a readable message, and changes nothing", async () => {
    const { employeeId } = await newContract("Raced");
    const sent = await send(employeeId, { action: "CLOSE" });
    await withTransaction((conn) => employmentService.endEmployment(conn, { id: null, activeCampusId: CAMPUS }, { employeeId, leftOn: today, reason: "RESIGNED" })); // someone else ended it meanwhile
    const decided = await approvalService.decide(approver, sent.assignmentId, { outcome: "APPROVED" });
    expect(decided.status).toBe("APPROVED");
    const run = await executionService.run(approver, sent.requestId);
    expect(run.status).toBe("FAILED");
    expect(run.error).toMatch(/already changed/);
    expect((await termOf(employeeId)).left_on).toBe(today); // the resignation stands; the closure did not overwrite it
  });
});
