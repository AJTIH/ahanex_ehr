import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
let orgA;
let orgB;
let deptsA = [];
beforeAll(async () => {
  CAMPUS = await campusId();
  const orgs = (await db.query("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 2", [CAMPUS]))[0];
  orgA = Number(orgs[0].id);
  orgB = orgs[1] ? Number(orgs[1].id) : null;
  deptsA = (await db.query("SELECT id FROM departments WHERE organization_id = ? ORDER BY id LIMIT 3", [orgA]))[0].map((d) => Number(d.id));
});
afterAll(closePool);

const code = () => unique("W").slice(0, 38).toUpperCase();
const insertWorkflow = (fields = {}) => {
  const row = { campus_id: CAMPUS, organization_id: orgA, document_type: "PROBATION_CONFIRMATION", code: code(), name: unique("WF"), scope: "ORGANIZATION", is_active: 1, ...fields };
  const cols = Object.keys(row);
  return db.query(`INSERT INTO approval_workflows (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`, cols.map((c) => row[c]));
};
const insertDepartment = (workflowId, departmentId, { documentType = "PROBATION_CONFIRMATION", isActive = 1 } = {}) =>
  db.query("INSERT INTO approval_workflow_departments (workflow_id, department_id, campus_id, document_type, is_active) VALUES (?, ?, ?, ?, ?)", [workflowId, departmentId, CAMPUS, documentType, isActive]);

// Migration 0068 (approval workflow v2) against a real MySQL.
describe("migration 0068 — approval workflow definitions", () => {
  it("creates the five tables", async () => {
    const [rows] = await db.query(
      "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('approval_workflows','approval_workflow_departments','approval_workflow_versions','approval_workflow_stages','approval_stage_approvers')",
    );
    expect(rows.map((r) => r.name).sort()).toEqual(["approval_stage_approvers", "approval_workflow_departments", "approval_workflow_stages", "approval_workflow_versions", "approval_workflows"]);
  });

  it("seeds the Publish right for the admin roles", async () => {
    const granted = await one(
      "SELECT COUNT(*) AS n FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id WHERE r.code = 'ADMIN' AND p.code = 'APPROVAL_WORKFLOW.PUBLISH'",
    );
    expect(Number(granted.n)).toBe(1);
  });

  it("refuses two workflows with the same code, or the same name for one document", async () => {
    const name = unique("DUP");
    const c = code();
    await insertWorkflow({ name, scope: "DEPARTMENT", code: c });
    await expect(insertWorkflow({ name, scope: "DEPARTMENT" })).rejects.toThrow(/Duplicate/i);
    await expect(insertWorkflow({ code: c, scope: "DEPARTMENT" })).rejects.toThrow(/Duplicate/i);
  });

  it("allows one active whole-organization workflow per organization and document, but another once it is switched off", async () => {
    const kind = "EMPLOYEE_PROFILE";
    await db.query("UPDATE approval_workflows SET is_active = 0 WHERE campus_id = ? AND document_type = ? AND organization_id = ? AND scope = 'ORGANIZATION'", [CAMPUS, kind, orgA]);
    const [first] = await insertWorkflow({ document_type: kind });
    await expect(insertWorkflow({ document_type: kind })).rejects.toThrow(/Duplicate/i);
    await db.query("UPDATE approval_workflows SET is_active = 0 WHERE id = ?", [first.insertId]);
    await expect(insertWorkflow({ document_type: kind })).resolves.toBeDefined();
    await db.query("UPDATE approval_workflows SET is_active = 0 WHERE campus_id = ? AND document_type = ? AND scope = 'ORGANIZATION'", [CAMPUS, kind]);
  });

  it("allows an organization-wide workflow in each organization", async () => {
    if (orgB == null) return;
    const kind = "CONTRACT_RENEWAL";
    await db.query("UPDATE approval_workflows SET is_active = 0 WHERE campus_id = ? AND document_type = ? AND scope = 'ORGANIZATION'", [CAMPUS, kind]);
    await expect(insertWorkflow({ document_type: kind, organization_id: orgA })).resolves.toBeDefined();
    await expect(insertWorkflow({ document_type: kind, organization_id: orgB })).resolves.toBeDefined();
    await db.query("UPDATE approval_workflows SET is_active = 0 WHERE campus_id = ? AND document_type = ? AND scope = 'ORGANIZATION'", [CAMPUS, kind]);
  });

  it("holds a department in only one active workflow per document, and lets one workflow hold several", async () => {
    if (deptsA.length < 2) return;
    const [a] = await insertWorkflow({ scope: "DEPARTMENT" });
    const [b] = await insertWorkflow({ scope: "DEPARTMENT" });
    await insertDepartment(a.insertId, deptsA[0]);
    await insertDepartment(a.insertId, deptsA[1]); // one workflow, several departments
    await expect(insertDepartment(b.insertId, deptsA[0])).rejects.toThrow(/Duplicate/i); // taken by the other active workflow
    const [c] = await insertWorkflow({ scope: "DEPARTMENT", document_type: "EMPLOYEE_PROFILE" });
    await expect(insertDepartment(c.insertId, deptsA[0], { documentType: "EMPLOYEE_PROFILE" })).resolves.toBeDefined(); // another document: fine
    await db.query("UPDATE approval_workflow_departments SET is_active = 0 WHERE workflow_id = ?", [c.insertId]);
    await db.query("UPDATE approval_workflow_departments SET is_active = 0 WHERE workflow_id = ?", [a.insertId]);
    await expect(insertDepartment(b.insertId, deptsA[0])).resolves.toBeDefined(); // freed once the first is switched off
    await db.query("UPDATE approval_workflow_departments SET is_active = 0 WHERE workflow_id IN (?, ?)", [a.insertId, b.insertId]);
  });

  it("keeps at most one draft and one published version per workflow", async () => {
    const [wf] = await insertWorkflow({ scope: "DEPARTMENT" });
    const version = (no, status) => db.query("INSERT INTO approval_workflow_versions (workflow_id, version_no, status) VALUES (?, ?, ?)", [wf.insertId, no, status]);
    await version(1, "PUBLISHED");
    await expect(version(2, "PUBLISHED")).rejects.toThrow(/Duplicate/i);
    await version(2, "DRAFT");
    await expect(version(3, "DRAFT")).rejects.toThrow(/Duplicate/i);
    await expect(version(3, "RETIRED")).resolves.toBeDefined();
  });

  it("needs required_count exactly when the rule is COUNT", async () => {
    const [wf] = await insertWorkflow({ scope: "DEPARTMENT" });
    const [ver] = await db.query("INSERT INTO approval_workflow_versions (workflow_id, version_no) VALUES (?, 1)", [wf.insertId]);
    const stage = (rule, count) => db.query("INSERT INTO approval_workflow_stages (version_id, stage_no, name, completion_rule, required_count) VALUES (?, ?, 'S', ?, ?)", [ver.insertId, Math.floor(Math.random() * 1e6), rule, count]);
    await expect(stage("COUNT", null)).rejects.toThrow(/check constraint/i);
    await expect(stage("ANY", 2)).rejects.toThrow(/check constraint/i);
    await expect(stage("COUNT", 2)).resolves.toBeDefined();
  });

  it("makes a named-department approver carry its department and a person approver carry its user", async () => {
    const [wf] = await insertWorkflow({ scope: "DEPARTMENT" });
    const [ver] = await db.query("INSERT INTO approval_workflow_versions (workflow_id, version_no) VALUES (?, 1)", [wf.insertId]);
    const [stage] = await db.query("INSERT INTO approval_workflow_stages (version_id, stage_no, name) VALUES (?, 1, 'S')", [ver.insertId]);
    await expect(db.query("INSERT INTO approval_stage_approvers (stage_id, source) VALUES (?, 'NAMED_DEPT')", [stage.insertId])).rejects.toThrow(/check constraint/i);
    await expect(db.query("INSERT INTO approval_stage_approvers (stage_id, source) VALUES (?, 'PERSON')", [stage.insertId])).rejects.toThrow(/check constraint/i);
    await expect(db.query("INSERT INTO approval_stage_approvers (stage_id, source) VALUES (?, 'DEPT_HEAD')", [stage.insertId])).resolves.toBeDefined();
  });
});

// Migration 0079 (a stage can be skipped when nobody can act) against a real MySQL.
describe("migration 0079 — approval stage skip", () => {
  it("adds the skip flag (default 0) to workflow stages and to a request's stages", async () => {
    const [rows] = await db.query(
      "SELECT table_name AS tbl, column_default AS dflt FROM information_schema.columns WHERE table_schema = DATABASE() AND column_name = 'skip_if_no_approver' AND table_name IN ('approval_workflow_stages','approval_request_stages') ORDER BY table_name",
    );
    expect(rows.map((r) => [r.tbl, String(r.dflt)])).toEqual([["approval_request_stages", "0"], ["approval_workflow_stages", "0"]]);
  });

  it("lets a request stage have the SKIPPED status", async () => {
    const col = await one("SELECT column_type AS t FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'approval_request_stages' AND column_name = 'status'");
    expect(col.t).toContain("'SKIPPED'");
  });
});
