import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { actorFor } from "../../../../test-support/integration-actor.js";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

const { approvalService } = await import("@/features/approval/services/approvalService");
const { executionService } = await import("@/features/approval/services/executionService");

// A stage flagged "skip when nobody can act" against a real MySQL (migration 0079). The employee has their own login, which is also the named
// person of stage 1, so nobody else can decide stage 1: it is SKIPPED with a reason and stage 2 opens. Uses the EMPLOYEE_PROFILE kind (no switch,
// its approved action is a no-op).
const KIND = "EMPLOYEE_PROFILE";

let CAMPUS;
let org;
let requester;
let selfUserId; // the employee's own login: named on stage 1, so nobody else can act there
let approver; // stage 2
let workflowId;
let employeeId;

async function createWorkflow(stage1Skippable) {
  const [workflow] = await db.execute("INSERT INTO approval_workflows (campus_id, organization_id, document_type, code, name, scope, is_active) VALUES (?, ?, ?, ?, ?, 'ORGANIZATION', 1)", [CAMPUS, org, KIND, unique("SKIP").slice(0, 38), unique("Skip workflow")]);
  workflowId = Number(workflow.insertId);
  const [version] = await db.execute("INSERT INTO approval_workflow_versions (workflow_id, version_no, status, published_at) VALUES (?, 1, 'PUBLISHED', NOW(3))", [workflowId]);
  const [s1] = await db.execute("INSERT INTO approval_workflow_stages (version_id, stage_no, name, stage_type, completion_rule, skip_if_no_approver) VALUES (?, 1, 'Head', 'APPROVAL', 'ANY', ?)", [version.insertId, stage1Skippable ? 1 : 0]);
  await db.execute("INSERT INTO approval_stage_approvers (stage_id, source, user_id) VALUES (?, 'PERSON', ?)", [s1.insertId, selfUserId]);
  const [s2] = await db.execute("INSERT INTO approval_workflow_stages (version_id, stage_no, name, stage_type, completion_rule) VALUES (?, 2, 'HR', 'APPROVAL', 'ANY')", [version.insertId]);
  await db.execute("INSERT INTO approval_stage_approvers (stage_id, source, user_id) VALUES (?, 'PERSON', ?)", [s2.insertId, approver.id]);
}
const stagesOf = (requestId) => db.execute("SELECT stage_no, status, held_reason, skip_if_no_approver FROM approval_request_stages WHERE request_id = ? ORDER BY stage_no", [requestId]).then(([rows]) => rows);
const retire = async () => {
  if (workflowId) await db.execute("UPDATE approval_workflows SET is_active = 0 WHERE id = ?", [workflowId]);
  workflowId = null;
};

beforeAll(async () => {
  CAMPUS = await campusId();
  const free = await one("SELECT o.id FROM organizations o WHERE o.campus_id = ? AND NOT EXISTS (SELECT 1 FROM approval_workflows w WHERE w.organization_id = o.id AND w.document_type = ? AND w.is_active = 1) ORDER BY o.id LIMIT 1", [CAMPUS, KIND]);
  org = Number(free.id);
  requester = await actorFor(await createUserWithRole({ roleCode: "SUPER_ADMIN", campus: CAMPUS }), CAMPUS);
  approver = await actorFor(await createUserWithRole({ roleCode: "ADMIN", campus: CAMPUS }), CAMPUS);
  selfUserId = await createUserWithRole({ roleCode: "ADMIN", campus: CAMPUS });
  const personId = (await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Skip person")]))[0].insertId;
  await db.execute("UPDATE users SET person_id = ? WHERE id = ?", [personId, selfUserId]);
  employeeId = await createTestEmployee({ campusId: CAMPUS, personId, organizationId: org, joinedOn: "2026-01-05" });
});
afterAll(async () => {
  await retire(); // leave nothing in force for the other files
  await closePool();
});

describe("a stage flagged to skip when nobody can act", () => {
  it("is SKIPPED with a reason when the only named approver is the employee, and the next stage opens", async () => {
    await createWorkflow(true);
    const { requestId } = await approvalService.submit(requester, { documentType: KIND, subjectId: employeeId });
    const stages = await stagesOf(requestId);
    expect(stages[0].status).toBe("SKIPPED");
    expect(stages[0].held_reason).toMatch(/^Skipped: nobody could act/);
    expect(Number(stages[0].skip_if_no_approver)).toBe(1);
    expect(stages[1].status).toBe("ACTIVE");
    const assignment = await one("SELECT a.id, a.user_id FROM approval_assignments a JOIN approval_request_stages s ON s.id = a.request_stage_id WHERE s.request_id = ? AND s.stage_no = 2", [requestId]);
    expect(Number(assignment.user_id)).toBe(approver.id);
    const audit = await one("SELECT COUNT(*) AS n FROM audit_events WHERE entity_type = 'approval_requests' AND entity_id = ? AND summary LIKE '%skipped%'", [requestId]);
    expect(Number(audit.n)).toBe(1);

    // approving the last stage ends the request and queues its approved action
    const result = await approvalService.decide(approver, Number(assignment.id), { outcome: "APPROVED" });
    expect(result.status).toBe("APPROVED");
    expect(result.executionId).toBeTruthy();
    expect(await executionService.run(approver, result.requestId)).toEqual({ status: "DONE" });
    await retire();
  });

  it("is HELD, as before, when the stage is not flagged", async () => {
    await createWorkflow(false);
    const { requestId } = await approvalService.submit(requester, { documentType: KIND, subjectId: employeeId });
    const stages = await stagesOf(requestId);
    expect(stages[0].status).toBe("HELD");
    expect(stages[1].status).toBe("WAITING");
    await approvalService.cancel(requester, requestId);
    await retire();
  });
});
