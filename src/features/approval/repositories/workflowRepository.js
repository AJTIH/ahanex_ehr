import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only (rule 4). Tables: approval_workflows, approval_workflow_departments, approval_workflow_versions, approval_workflow_stages,
// approval_stage_approvers (migration 0068).

const COLUMNS = `w.id, w.campus_id, w.organization_id, o.name AS organization_name, w.document_type, w.code, w.name, w.scope, w.description, w.is_active,
  (SELECT v.version_no FROM approval_workflow_versions v WHERE v.workflow_id = w.id AND v.status = 'PUBLISHED' LIMIT 1) AS published_version_no,
  (SELECT v.version_no FROM approval_workflow_versions v WHERE v.workflow_id = w.id AND v.status = 'DRAFT' LIMIT 1) AS draft_version_no,
  (SELECT COUNT(*) FROM approval_workflow_versions v WHERE v.workflow_id = w.id) AS version_count`;
const FROM = "approval_workflows w JOIN organizations o ON o.id = w.organization_id";
const like = (search) => `%${String(search).replace(/[\\%_]/g, "\\$&")}%`;

function filterSql(campusId, { search = "", documentType = null, active = null }) {
  const where = ["w.campus_id = ?"];
  const params = [campusId];
  if (search) { where.push("(w.name LIKE ? OR w.code LIKE ?)"); params.push(like(search), like(search)); }
  if (documentType) { where.push("w.document_type = ?"); params.push(documentType); }
  if (active !== null) { where.push("w.is_active = ?"); params.push(active ? 1 : 0); }
  return { sql: where.join(" AND "), params };
}

// A page of the campus's workflows. limit / offset are integers the service has clamped.
export async function listRows(campusId, filters, { limit, offset }, conn = db) {
  const { sql, params } = filterSql(campusId, filters);
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM ${FROM} WHERE ${sql} ORDER BY w.document_type, o.name, w.name LIMIT ${Number(limit)} OFFSET ${Number(offset)}`, params);
  return rows;
}

export async function countRows(campusId, filters, conn = db) {
  const { sql, params } = filterSql(campusId, filters);
  const [[row]] = await conn.execute(`SELECT COUNT(*) AS n FROM approval_workflows w WHERE ${sql}`, params);
  return Number(row.n);
}

export async function getRow(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM ${FROM} WHERE w.id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export async function getRowForUpdate(id, conn) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM ${FROM} WHERE w.id = ? LIMIT 1 FOR UPDATE`, [id]);
  return rows[0] ?? null;
}

export async function findByName(campusId, documentType, name, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM approval_workflows WHERE campus_id = ? AND document_type = ? AND name = ? LIMIT 1", [campusId, documentType, name]);
  return rows[0] ?? null;
}

export async function findByCode(campusId, code, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM approval_workflows WHERE campus_id = ? AND code = ? LIMIT 1", [campusId, code]);
  return rows[0] ?? null;
}

export async function insertWorkflow(w, conn) {
  const [result] = await conn.execute(
    `INSERT INTO approval_workflows (campus_id, organization_id, document_type, code, name, scope, description, is_active, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    [w.campusId, w.organizationId, w.documentType, w.code, w.name, w.scope, w.description, w.userId, w.userId],
  );
  return Number(result.insertId);
}

export async function updateDetails(id, w, conn) {
  await conn.execute("UPDATE approval_workflows SET name = ?, description = ?, updated_by = ? WHERE id = ?", [w.name, w.description, w.userId, id]);
}

export async function setActive(id, isActive, userId, conn) {
  await conn.execute("UPDATE approval_workflows SET is_active = ?, updated_by = ? WHERE id = ?", [isActive ? 1 : 0, userId, id]);
}

// ---- departments of a DEPARTMENT workflow ----------------------------------------------------------------

export async function listDepartmentsOf(workflowIds, conn = db) {
  if (!workflowIds.length) return [];
  const marks = workflowIds.map(() => "?").join(",");
  const [rows] = await conn.execute(
    `SELECT wd.workflow_id, wd.department_id, d.name AS department_name FROM approval_workflow_departments wd JOIN departments d ON d.id = wd.department_id
     WHERE wd.workflow_id IN (${marks}) ORDER BY d.name`,
    workflowIds,
  );
  return rows;
}

export async function insertDepartment(workflowId, departmentId, { campusId, documentType, isActive }, conn) {
  await conn.execute(
    "INSERT INTO approval_workflow_departments (workflow_id, department_id, campus_id, document_type, is_active) VALUES (?, ?, ?, ?, ?)",
    [workflowId, departmentId, campusId, documentType, isActive ? 1 : 0],
  );
}

export async function deleteDepartment(workflowId, departmentId, conn) {
  await conn.execute("DELETE FROM approval_workflow_departments WHERE workflow_id = ? AND department_id = ?", [workflowId, departmentId]);
}

export async function setDepartmentsActive(workflowId, isActive, conn) {
  await conn.execute("UPDATE approval_workflow_departments SET is_active = ? WHERE workflow_id = ?", [isActive ? 1 : 0, workflowId]);
}

// The ids among `ids` that are active departments of the organization (so a workflow cannot list a department of another organization).
export async function departmentsOfOrganization(organizationId, ids, conn = db) {
  if (!ids.length) return [];
  const marks = ids.map(() => "?").join(",");
  const [rows] = await conn.execute(`SELECT id FROM departments WHERE organization_id = ? AND is_active = 1 AND id IN (${marks})`, [organizationId, ...ids]);
  return rows.map((r) => Number(r.id));
}

// The active workflows already holding one of these departments for a document kind (other than `exceptWorkflowId`): [{ department_id, workflow_id, name }].
export async function departmentClashes(campusId, documentType, ids, exceptWorkflowId, conn = db) {
  if (!ids.length) return [];
  const marks = ids.map(() => "?").join(",");
  const [rows] = await conn.execute(
    `SELECT wd.department_id, w.id AS workflow_id, w.name FROM approval_workflow_departments wd JOIN approval_workflows w ON w.id = wd.workflow_id
     WHERE wd.campus_id = ? AND wd.document_type = ? AND wd.is_active = 1 AND wd.workflow_id <> ? AND wd.department_id IN (${marks})`,
    [campusId, documentType, exceptWorkflowId ?? 0, ...ids],
  );
  return rows;
}

// The active organization-wide workflow of an organization for a kind (other than `exceptWorkflowId`), or null.
export async function organizationClash(campusId, documentType, organizationId, exceptWorkflowId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT id, name FROM approval_workflows WHERE campus_id = ? AND document_type = ? AND organization_id = ? AND scope = 'ORGANIZATION' AND is_active = 1 AND id <> ? LIMIT 1",
    [campusId, documentType, organizationId, exceptWorkflowId ?? 0],
  );
  return rows[0] ?? null;
}

// What is taken, for the pickers: every active workflow of the campus with the departments it holds. Bounded.
export async function listActiveCoverage(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT w.id, w.name, w.document_type, w.scope, w.organization_id, wd.department_id
     FROM approval_workflows w LEFT JOIN approval_workflow_departments wd ON wd.workflow_id = w.id
     WHERE w.campus_id = ? AND w.is_active = 1 ORDER BY w.id LIMIT 5000`,
    [campusId],
  );
  return rows;
}

// ---- versions, stages, approvers ---------------------------------------------------------------------------

export async function insertVersion(workflowId, versionNo, status, note, userId, conn) {
  const [result] = await conn.execute("INSERT INTO approval_workflow_versions (workflow_id, version_no, status, note, created_by) VALUES (?, ?, ?, ?, ?)", [workflowId, versionNo, status, note, userId]);
  return Number(result.insertId);
}

export async function nextVersionNo(workflowId, conn) {
  const [[row]] = await conn.execute("SELECT COALESCE(MAX(version_no), 0) + 1 AS n FROM approval_workflow_versions WHERE workflow_id = ?", [workflowId]);
  return Number(row.n);
}

const VERSION_COLUMNS = `v.id, v.workflow_id, v.version_no, v.status, v.note, v.created_at, v.created_by, v.published_at, v.published_by,
  cu.display_name AS created_by_name, pu.display_name AS published_by_name,
  (SELECT COUNT(*) FROM approval_workflow_stages s WHERE s.version_id = v.id) AS stage_count`;
const VERSION_FROM = "approval_workflow_versions v LEFT JOIN users cu ON cu.id = v.created_by LEFT JOIN users pu ON pu.id = v.published_by";

export async function listVersions(workflowId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${VERSION_COLUMNS} FROM ${VERSION_FROM} WHERE v.workflow_id = ? ORDER BY v.version_no DESC LIMIT 200`, [workflowId]);
  return rows;
}

export async function getVersionByNo(workflowId, versionNo, conn = db) {
  const [rows] = await conn.execute(`SELECT ${VERSION_COLUMNS} FROM ${VERSION_FROM} WHERE v.workflow_id = ? AND v.version_no = ? LIMIT 1`, [workflowId, versionNo]);
  return rows[0] ?? null;
}

export async function getVersionById(versionId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${VERSION_COLUMNS} FROM ${VERSION_FROM} WHERE v.id = ? LIMIT 1`, [versionId]);
  return rows[0] ?? null;
}

// The version a screen opens: the draft being worked on, else the one in force, else the newest.
export async function defaultVersion(workflowId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${VERSION_COLUMNS} FROM ${VERSION_FROM} WHERE v.workflow_id = ?
     ORDER BY (v.status = 'DRAFT') DESC, (v.status = 'PUBLISHED') DESC, v.version_no DESC LIMIT 1`,
    [workflowId],
  );
  return rows[0] ?? null;
}

export async function getVersionOfStatus(workflowId, status, conn = db) {
  const [rows] = await conn.execute(`SELECT ${VERSION_COLUMNS} FROM ${VERSION_FROM} WHERE v.workflow_id = ? AND v.status = ? LIMIT 1`, [workflowId, status]);
  return rows[0] ?? null;
}

export async function retireVersion(versionId, conn) {
  await conn.execute("UPDATE approval_workflow_versions SET status = 'RETIRED' WHERE id = ?", [versionId]);
}

export async function publishVersion(versionId, userId, conn) {
  await conn.execute("UPDATE approval_workflow_versions SET status = 'PUBLISHED', published_at = CURRENT_TIMESTAMP(3), published_by = ? WHERE id = ?", [userId, versionId]);
}

export async function updateVersionNote(versionId, note, conn) {
  await conn.execute("UPDATE approval_workflow_versions SET note = ? WHERE id = ?", [note, versionId]);
}

export async function deleteVersion(versionId, conn) {
  await deleteStagesOf(versionId, conn);
  await conn.execute("DELETE FROM approval_workflow_versions WHERE id = ?", [versionId]);
}

export async function deleteStagesOf(versionId, conn) {
  await conn.execute("DELETE a FROM approval_stage_approvers a JOIN approval_workflow_stages s ON s.id = a.stage_id WHERE s.version_id = ?", [versionId]);
  await conn.execute("DELETE FROM approval_workflow_stages WHERE version_id = ?", [versionId]);
}

export async function insertStage(versionId, stageNo, s, conn) {
  const [result] = await conn.execute(
    "INSERT INTO approval_workflow_stages (version_id, stage_no, name, stage_type, completion_rule, required_count, due_days, skip_if_no_approver) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [versionId, stageNo, s.name, s.stageType, s.completionRule, s.requiredCount, s.dueDays, s.skipIfNoApprover ? 1 : 0],
  );
  return Number(result.insertId);
}

export async function insertApprover(stageId, a, conn) {
  await conn.execute("INSERT INTO approval_stage_approvers (stage_id, source, department_id, role_id, user_id) VALUES (?, ?, ?, ?, ?)", [stageId, a.source, a.departmentId, a.roleId, a.userId]);
}

export async function listStages(versionId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT id, stage_no, name, stage_type, completion_rule, required_count, due_days, skip_if_no_approver FROM approval_workflow_stages WHERE version_id = ? ORDER BY stage_no",
    [versionId],
  );
  return rows;
}

export async function listApprovers(stageIds, conn = db) {
  if (!stageIds.length) return [];
  const marks = stageIds.map(() => "?").join(",");
  const [rows] = await conn.execute(
    `SELECT a.id, a.stage_id, a.source, a.department_id, a.role_id, a.user_id, d.name AS department_name, r.name AS role_name, u.display_name AS user_name
     FROM approval_stage_approvers a
     LEFT JOIN departments d ON d.id = a.department_id LEFT JOIN roles r ON r.id = a.role_id LEFT JOIN users u ON u.id = a.user_id
     WHERE a.stage_id IN (${marks}) ORDER BY a.stage_id, a.id`,
    stageIds,
  );
  return rows;
}

// ---- matching (called by approvalService.submit through workflowService.findFor) -------------------------------

// The active DEPARTMENT workflow holding the department for a kind, with its version in force; null when there is none.
export async function findForDepartment(campusId, documentType, departmentId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT w.id, w.name, v.id AS version_id
     FROM approval_workflow_departments wd
     JOIN approval_workflows w ON w.id = wd.workflow_id AND w.is_active = 1 AND w.scope = 'DEPARTMENT'
     JOIN approval_workflow_versions v ON v.workflow_id = w.id AND v.status = 'PUBLISHED'
     WHERE wd.campus_id = ? AND wd.document_type = ? AND wd.department_id = ? AND wd.is_active = 1 LIMIT 1`,
    [campusId, documentType, departmentId],
  );
  return rows[0] ?? null;
}

// The active ORGANIZATION workflow of the organization for a kind, with its version in force; null when there is none.
export async function findForOrganization(campusId, documentType, organizationId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT w.id, w.name, v.id AS version_id
     FROM approval_workflows w JOIN approval_workflow_versions v ON v.workflow_id = w.id AND v.status = 'PUBLISHED'
     WHERE w.campus_id = ? AND w.document_type = ? AND w.organization_id = ? AND w.scope = 'ORGANIZATION' AND w.is_active = 1 LIMIT 1`,
    [campusId, documentType, organizationId],
  );
  return rows[0] ?? null;
}

// What the screens' pickers show: the campus's active departments and organizations, every role, and active people. Bounded.
export async function listOptions(campusId, conn = db) {
  const [departments] = await conn.execute(
    "SELECT d.id, d.name, d.organization_id, o.name AS organization_name FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE o.campus_id = ? AND d.is_active = 1 ORDER BY o.name, d.name LIMIT 1000",
    [campusId],
  );
  const [organizations] = await conn.execute("SELECT id, name FROM organizations WHERE campus_id = ? AND is_active = 1 ORDER BY name LIMIT 100", [campusId]);
  const [roles] = await conn.execute("SELECT id, name FROM roles WHERE is_active = 1 ORDER BY name LIMIT 200", []);
  const [people] = await conn.execute("SELECT id, display_name, username FROM users WHERE status = 'ACTIVE' ORDER BY display_name LIMIT 500", []);
  return { departments, organizations, roles, people };
}
