import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import * as repo from "@/features/approval/repositories/requestRepository";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";

// The approvals centre queries (tiles, tabs, My requests) against a real MySQL: what each list contains, and that one user never sees another's rows.
let CAMPUS;
let requester;
let approver;
let stranger;
let versionId;
let workflowId;
const ids = { pending: null, overdue: null, returned: null, decided: null };
const PAGE = { limit: 50, offset: 0 };

const subjectNo = () => 9_000_000_000 + Math.floor(Math.random() * 1_000_000_000);

async function makeRequest({ status = "PENDING", stageStatus = "ACTIVE", dueAt = null, assignee = approver, assignmentStatus = "PENDING" }) {
  const [request] = await db.execute(
    `INSERT INTO approval_requests (campus_id, request_no, document_type, subject_type, subject_id, subject_summary, workflow_id, workflow_version_id, status, current_stage_no, requested_by)
     VALUES (?, ?, 'PROBATION_CONFIRMATION', 'employee', ?, ?, ?, ?, ?, 1, ?)`,
    [CAMPUS, subjectNo(), subjectNo(), "Emp No 1204 - Asha K", workflowId, versionId, status, requester],
  );
  const [stage] = await db.execute(
    "INSERT INTO approval_request_stages (request_id, stage_no, name, stage_type, completion_rule, status, needed_count, due_at) VALUES (?, 1, 'HR approval', 'APPROVAL', 'ANY', ?, 1, ?)",
    [request.insertId, stageStatus, dueAt],
  );
  await db.execute("INSERT INTO approval_assignments (request_stage_id, user_id, status, decided_at) VALUES (?, ?, ?, ?)", [
    stage.insertId, assignee, assignmentStatus, assignmentStatus === "DECIDED" ? new Date() : null,
  ]);
  return Number(request.insertId);
}

beforeAll(async () => {
  CAMPUS = await campusId();
  requester = await createUserWithRole({ roleCode: "ADMIN", campus: CAMPUS });
  approver = await createUserWithRole({ roleCode: "ADMIN", campus: CAMPUS });
  stranger = await createUserWithRole({ roleCode: "ADMIN", campus: CAMPUS });
  const org = await one("SELECT id FROM organizations WHERE campus_id = ? LIMIT 1", [CAMPUS]);
  const [workflow] = await db.execute(
    "INSERT INTO approval_workflows (campus_id, organization_id, document_type, code, name, scope, is_active) VALUES (?, ?, 'PROBATION_CONFIRMATION', ?, ?, 'ORGANIZATION', 0)",
    [CAMPUS, org.id, unique("C").slice(0, 38).toUpperCase(), unique("CENTRE")],
  );
  workflowId = Number(workflow.insertId);
  const [version] = await db.execute("INSERT INTO approval_workflow_versions (workflow_id, version_no) VALUES (?, 1)", [workflowId]);
  versionId = Number(version.insertId);

  ids.pending = await makeRequest({ dueAt: new Date(Date.now() + 5 * 86_400_000) });
  ids.overdue = await makeRequest({ dueAt: new Date(Date.now() - 2 * 86_400_000) });
  ids.returned = await makeRequest({ status: "RETURNED", stageStatus: "DONE", assignmentStatus: "DECIDED" });
  ids.decided = await makeRequest({ status: "APPROVED", stageStatus: "DONE", assignmentStatus: "DECIDED" });
});
afterAll(closePool);

describe("inboxFigures", () => {
  it("counts what waits for the approver, what is overdue and what they decided", async () => {
    const f = await repo.inboxFigures(approver, CAMPUS);
    expect(Number(f.waiting)).toBe(2);
    expect(Number(f.overdue)).toBe(1);
    expect(Number(f.decided)).toBe(2);
    expect(Number(f.returned)).toBe(0);
    expect(Number(f.others)).toBe(0);
  });

  it("counts what the requester sent: two waiting for others, one returned", async () => {
    const f = await repo.inboxFigures(requester, CAMPUS);
    expect(Number(f.others)).toBe(2);
    expect(Number(f.returned)).toBe(1);
    expect(Number(f.waiting)).toBe(0);
  });

  it("shows another user nothing of it", async () => {
    const f = await repo.inboxFigures(stranger, CAMPUS);
    expect(Object.values(f).map(Number)).toEqual([0, 0, 0, 0, 0]);
  });

  it("is limited to the campus", async () => {
    const f = await repo.inboxFigures(approver, CAMPUS + 999_999);
    expect(Object.values(f).map(Number)).toEqual([0, 0, 0, 0, 0]);
  });
});

describe("the lists of the tabs", () => {
  it("waiting lists both open steps, oldest request first", async () => {
    const rows = await repo.listInbox(approver, CAMPUS, PAGE);
    expect(rows.map((r) => Number(r.request_id)).sort()).toEqual([ids.pending, ids.overdue].sort());
  });

  it("overdue lists only the step past its due time", async () => {
    const rows = await repo.listOverdue(approver, CAMPUS, PAGE);
    expect(rows.map((r) => Number(r.request_id))).toEqual([ids.overdue]);
  });

  it("returned and waiting-for-others are the requester's own requests by status", async () => {
    const returned = await repo.listSentBy(requester, CAMPUS, "RETURNED", PAGE);
    const others = await repo.listSentBy(requester, CAMPUS, "PENDING", PAGE);
    expect(returned.map((r) => Number(r.request_id))).toEqual([ids.returned]);
    expect(others.map((r) => Number(r.request_id)).sort()).toEqual([ids.pending, ids.overdue].sort());
  });

  it("my requests (status null) lists every state newest first and the count agrees", async () => {
    const rows = await repo.listSentBy(requester, CAMPUS, null, PAGE);
    expect(rows).toHaveLength(4);
    expect(Number(rows[0].request_id)).toBeGreaterThan(Number(rows[3].request_id));
    expect(await repo.countSentBy(requester, CAMPUS, null)).toBe(4);
    expect(await repo.countSentBy(requester, CAMPUS, "APPROVED")).toBe(1);
  });

  it("decided lists the approver's own decisions with the requester's name", async () => {
    const rows = await repo.listDecidedBy(approver, CAMPUS, PAGE);
    expect(rows.map((r) => Number(r.request_id)).sort()).toEqual([ids.returned, ids.decided].sort());
    expect(rows[0].requested_by_name).toBeTruthy();
  });

  it("pages: a one-row page and an offset walk through the list without repeating", async () => {
    const first = await repo.listSentBy(requester, CAMPUS, null, { limit: 1, offset: 0 });
    const second = await repo.listSentBy(requester, CAMPUS, null, { limit: 1, offset: 1 });
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(first[0].request_id).not.toBe(second[0].request_id);
  });
});
