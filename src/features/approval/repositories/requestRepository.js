import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only for the running side of approvals (migration 0063). approvalService is the one writer.

const REQUEST_COLUMNS = `r.id, r.campus_id, r.request_no, r.document_type, r.subject_type, r.subject_id, r.subject_summary, r.subject_employee_id,
  r.subject_department_id, r.subject_organization_id, r.workflow_id, r.workflow_version_id, r.status, r.current_stage_no, r.payload,
  r.requested_by, r.requested_at, r.completed_at`;

export async function insertRequest(r, conn) {
  const [result] = await conn.execute(
    `INSERT INTO approval_requests (campus_id, request_no, document_type, subject_type, subject_id, subject_summary, subject_employee_id,
       subject_department_id, subject_organization_id, workflow_id, workflow_version_id, status, current_stage_no, payload, requested_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', NULL, ?, ?)`,
    [r.campusId, r.requestNo, r.documentType, r.subjectType, r.subjectId, r.subjectSummary, r.subjectEmployeeId, r.subjectDepartmentId, r.subjectOrganizationId,
      r.workflowId, r.workflowVersionId, r.payload == null ? null : JSON.stringify(r.payload), r.requestedBy],
  );
  return Number(result.insertId);
}

export async function getRequest(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${REQUEST_COLUMNS} FROM approval_requests r WHERE r.id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export async function getRequestForUpdate(id, conn) {
  const [rows] = await conn.execute(`SELECT ${REQUEST_COLUMNS} FROM approval_requests r WHERE r.id = ? LIMIT 1 FOR UPDATE`, [id]);
  return rows[0] ?? null;
}

export async function findOpenForSubject(campusId, documentType, subjectId, conn) {
  const [rows] = await conn.execute("SELECT id FROM approval_requests WHERE campus_id = ? AND document_type = ? AND subject_id = ? AND status = 'PENDING' LIMIT 1", [campusId, documentType, subjectId]);
  return rows[0] ?? null;
}

// The open (PENDING) requests of one kind for a page of subjects: [{ subject_id, id, request_no }]. One query for the whole page.
export async function listOpenForSubjects(campusId, documentType, subjectIds, conn = db) {
  if (!subjectIds.length) return [];
  const [rows] = await conn.execute(
    `SELECT subject_id, id, request_no FROM approval_requests WHERE campus_id = ? AND document_type = ? AND status = 'PENDING' AND subject_id IN (${subjectIds.map(() => "?").join(", ")})`,
    [campusId, documentType, ...subjectIds],
  );
  return rows;
}

// Adds / replaces keys of the request's payload (an approver's decision fields). Other keys stay.
export async function mergePayload(id, patch, conn) {
  await conn.execute("UPDATE approval_requests SET payload = JSON_MERGE_PATCH(COALESCE(payload, JSON_OBJECT()), CAST(? AS JSON)) WHERE id = ?", [JSON.stringify(patch), id]);
}

export async function setRequestState(id, { status, currentStageNo }, conn) {
  await conn.execute(
    "UPDATE approval_requests SET status = ?, current_stage_no = ?, completed_at = IF(? = 'PENDING', NULL, COALESCE(completed_at, CURRENT_TIMESTAMP(3))) WHERE id = ?",
    [status, currentStageNo, status, id],
  );
}

export async function insertStage(requestId, stage, conn) {
  const [result] = await conn.execute(
    "INSERT INTO approval_request_stages (request_id, stage_no, name, stage_type, completion_rule, required_count, due_days, skip_if_no_approver, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'WAITING')",
    [requestId, stage.stageNo, stage.name, stage.stageType, stage.completionRule, stage.requiredCount, stage.dueDays, stage.skipIfNoApprover ? 1 : 0],
  );
  return Number(result.insertId);
}

export async function listStages(requestId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT id, request_id, stage_no, name, stage_type, completion_rule, required_count, due_days, skip_if_no_approver, status, needed_count, held_reason, opened_at, due_at, closed_at
     FROM approval_request_stages WHERE request_id = ? ORDER BY stage_no`,
    [requestId],
  );
  return rows;
}

export async function getStageForUpdate(stageId, conn) {
  const [rows] = await conn.execute(
    `SELECT id, request_id, stage_no, name, stage_type, completion_rule, required_count, due_days, skip_if_no_approver, status, needed_count FROM approval_request_stages WHERE id = ? LIMIT 1 FOR UPDATE`,
    [stageId],
  );
  return rows[0] ?? null;
}

// ACTIVE: the stage waits for `neededCount` forward decisions; dueDays (or null) sets when it is overdue.
export async function activateStage(stageId, { neededCount, dueDays }, conn) {
  await conn.execute(
    `UPDATE approval_request_stages SET status = 'ACTIVE', needed_count = ?, held_reason = NULL, opened_at = COALESCE(opened_at, CURRENT_TIMESTAMP(3)),
       due_at = IF(? IS NULL, NULL, DATE_ADD(CURRENT_TIMESTAMP(3), INTERVAL ? DAY)) WHERE id = ?`,
    [neededCount, dueDays, dueDays, stageId],
  );
}

// SKIPPED: nobody could act on a stage flagged "skip when nobody can act"; the reason is kept in held_reason and shown on the request's timeline.
export async function skipStage(stageId, reason, conn) {
  await conn.execute(
    "UPDATE approval_request_stages SET status = 'SKIPPED', held_reason = ?, opened_at = COALESCE(opened_at, CURRENT_TIMESTAMP(3)), closed_at = CURRENT_TIMESTAMP(3) WHERE id = ?",
    [String(reason).slice(0, 255), stageId],
  );
}

export async function holdStage(stageId, reason, conn) {
  await conn.execute("UPDATE approval_request_stages SET status = 'HELD', held_reason = ?, opened_at = COALESCE(opened_at, CURRENT_TIMESTAMP(3)) WHERE id = ?", [String(reason).slice(0, 255), stageId]);
}

export async function closeStage(stageId, conn) {
  await conn.execute("UPDATE approval_request_stages SET status = 'DONE', closed_at = CURRENT_TIMESTAMP(3) WHERE id = ?", [stageId]);
}

export async function insertAssignment(stageId, userId, conn, viaDelegationId = null) {
  await conn.execute("INSERT IGNORE INTO approval_assignments (request_stage_id, user_id, via_delegation_id) VALUES (?, ?, ?)", [stageId, userId, viaDelegationId]);
}

// One of a pair decided (the delegator or the delegate): the other's still-pending assignment on the stage is cancelled, so the slot counts once.
// `assignment` = { user_id, via_delegation_id }. A delegate's decision cancels the delegator's own row; a delegator's decision cancels the delegated rows.
export async function cancelCounterpart(stageId, assignment, conn) {
  if (assignment.via_delegation_id != null) {
    await conn.execute(
      `UPDATE approval_assignments a JOIN approval_delegations d ON d.id = ? SET a.status = 'CANCELLED'
       WHERE a.request_stage_id = ? AND a.user_id = d.delegator_user_id AND a.via_delegation_id IS NULL AND a.status = 'PENDING'`,
      [assignment.via_delegation_id, stageId],
    );
  } else {
    await conn.execute(
      `UPDATE approval_assignments a JOIN approval_delegations d ON d.id = a.via_delegation_id SET a.status = 'CANCELLED'
       WHERE a.request_stage_id = ? AND d.delegator_user_id = ? AND a.status = 'PENDING'`,
      [stageId, assignment.user_id],
    );
  }
}

export async function getAssignmentRef(id, conn = db) {
  const [rows] = await conn.execute(
    "SELECT a.id, a.user_id, a.status, a.request_stage_id, s.request_id FROM approval_assignments a JOIN approval_request_stages s ON s.id = a.request_stage_id WHERE a.id = ? LIMIT 1",
    [id],
  );
  return rows[0] ?? null;
}

export async function getAssignmentForUpdate(id, conn) {
  const [rows] = await conn.execute("SELECT id, user_id, via_delegation_id, status, request_stage_id FROM approval_assignments WHERE id = ? LIMIT 1 FOR UPDATE", [id]);
  return rows[0] ?? null;
}

export async function markAssignmentDecided(id, conn) {
  await conn.execute("UPDATE approval_assignments SET status = 'DECIDED', decided_at = CURRENT_TIMESTAMP(3) WHERE id = ?", [id]);
}

export async function cancelPendingAssignments(stageId, conn) {
  await conn.execute("UPDATE approval_assignments SET status = 'CANCELLED' WHERE request_stage_id = ? AND status = 'PENDING'", [stageId]);
}

export async function countDecided(stageId, conn) {
  const [[row]] = await conn.execute("SELECT COUNT(*) AS n FROM approval_assignments WHERE request_stage_id = ? AND status = 'DECIDED'", [stageId]);
  return Number(row.n);
}

export async function listAssignments(requestId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, a.request_stage_id, a.user_id, a.status, a.decided_at, u.display_name AS user_name
     FROM approval_assignments a JOIN approval_request_stages s ON s.id = a.request_stage_id JOIN users u ON u.id = a.user_id
     WHERE s.request_id = ? ORDER BY s.stage_no, a.id LIMIT 500`,
    [requestId],
  );
  return rows;
}

export async function insertAction({ requestId, requestStageId = null, actorUserId, outcome, comment = null }, conn) {
  await conn.execute("INSERT INTO approval_actions (request_id, request_stage_id, actor_user_id, outcome, comment) VALUES (?, ?, ?, ?, ?)", [requestId, requestStageId, actorUserId, outcome, comment]);
}

export async function listActions(requestId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, a.request_stage_id, a.actor_user_id, a.outcome, a.comment, a.acted_at, u.display_name AS actor_name
     FROM approval_actions a JOIN users u ON u.id = a.actor_user_id WHERE a.request_id = ? ORDER BY a.acted_at, a.id LIMIT 500`,
    [requestId],
  );
  return rows;
}

export async function insertExecution(requestId, conn) {
  const [result] = await conn.execute("INSERT INTO approval_executions (request_id) VALUES (?)", [requestId]);
  return Number(result.insertId);
}

// Is this user named on any assignment of the request (so they may read it)?
export async function userIsAssigned(requestId, userId, conn = db) {
  const [[row]] = await conn.execute(
    "SELECT COUNT(*) AS n FROM approval_assignments a JOIN approval_request_stages s ON s.id = a.request_stage_id WHERE s.request_id = ? AND a.user_id = ?",
    [requestId, userId],
  );
  return Number(row.n) > 0;
}

// The inbox: the user's PENDING assignments on ACTIVE stages of PENDING requests at the campus, oldest first. limit / offset are clamped integers.
export async function listInbox(userId, campusId, { limit, offset }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id AS assignment_id, r.id AS request_id, r.request_no, r.document_type, r.subject_summary, r.requested_at, s.name AS stage_name, s.stage_type, s.due_at,
            ru.display_name AS requested_by_name
     FROM approval_assignments a
     JOIN approval_request_stages s ON s.id = a.request_stage_id AND s.status = 'ACTIVE'
     JOIN approval_requests r ON r.id = s.request_id AND r.status = 'PENDING' AND r.campus_id = ?
     JOIN users ru ON ru.id = r.requested_by
     WHERE a.user_id = ? AND a.status = 'PENDING' ORDER BY r.requested_at, r.id LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    [campusId, userId],
  );
  return rows;
}

export async function countInbox(userId, campusId, conn = db) {
  const [[row]] = await conn.execute(
    `SELECT COUNT(*) AS n FROM approval_assignments a
     JOIN approval_request_stages s ON s.id = a.request_stage_id AND s.status = 'ACTIVE'
     JOIN approval_requests r ON r.id = s.request_id AND r.status = 'PENDING' AND r.campus_id = ?
     WHERE a.user_id = ? AND a.status = 'PENDING'`,
    [campusId, userId],
  );
  return Number(row.n);
}

// The newest request for a document (any status), for the small status line on the employee screens.
export async function latestForSubject(campusId, documentType, subjectId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT id, request_no, status, requested_at, completed_at FROM approval_requests WHERE campus_id = ? AND document_type = ? AND subject_id = ? ORDER BY id DESC LIMIT 1",
    [campusId, documentType, subjectId],
  );
  return rows[0] ?? null;
}

// The stages held because nobody (or too few) could be found, of open requests at the campus. A bounded page, oldest first.
export async function listHeld(campusId, { limit, offset }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT s.id AS stage_id, s.stage_no, s.name AS stage_name, s.stage_type, s.completion_rule, s.required_count, s.held_reason, s.opened_at,
            r.id AS request_id, r.request_no, r.document_type, r.subject_summary, r.requested_at
     FROM approval_request_stages s JOIN approval_requests r ON r.id = s.request_id AND r.status = 'PENDING' AND r.campus_id = ?
     WHERE s.status = 'HELD' ORDER BY s.opened_at, s.id LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    [campusId],
  );
  return rows;
}

// ---- The approvals centre (tiles, tabs, My requests): reads only, all bounded by campus, user and a clamped page. ----

// The figures on the tiles and tab chips. "Overdue" is a waiting step past its due time; "returned" and "others" are requests the user sent.
export async function inboxFigures(userId, campusId, conn = db) {
  const [[row]] = await conn.execute(
    `SELECT
       (SELECT COUNT(*) FROM approval_assignments a JOIN approval_request_stages s ON s.id = a.request_stage_id AND s.status = 'ACTIVE'
          JOIN approval_requests r ON r.id = s.request_id AND r.status = 'PENDING' AND r.campus_id = ?
          WHERE a.user_id = ? AND a.status = 'PENDING') AS waiting,
       (SELECT COUNT(*) FROM approval_assignments a JOIN approval_request_stages s ON s.id = a.request_stage_id AND s.status = 'ACTIVE' AND s.due_at < UTC_TIMESTAMP(3)
          JOIN approval_requests r ON r.id = s.request_id AND r.status = 'PENDING' AND r.campus_id = ?
          WHERE a.user_id = ? AND a.status = 'PENDING') AS overdue,
       (SELECT COUNT(*) FROM approval_requests WHERE campus_id = ? AND requested_by = ? AND status = 'RETURNED') AS returned,
       (SELECT COUNT(*) FROM approval_requests WHERE campus_id = ? AND requested_by = ? AND status = 'PENDING') AS others,
       (SELECT COUNT(*) FROM approval_assignments a JOIN approval_request_stages s ON s.id = a.request_stage_id
          JOIN approval_requests r ON r.id = s.request_id AND r.campus_id = ?
          WHERE a.user_id = ? AND a.status = 'DECIDED') AS decided`,
    [campusId, userId, campusId, userId, campusId, userId, campusId, userId, campusId, userId],
  );
  return row;
}

// Waiting steps past their due time, oldest first (the Overdue tab).
export async function listOverdue(userId, campusId, { limit, offset }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id AS assignment_id, r.id AS request_id, r.request_no, r.document_type, r.subject_summary, r.requested_at, r.status, s.name AS stage_name, s.stage_type, s.due_at,
            ru.display_name AS requested_by_name
     FROM approval_assignments a
     JOIN approval_request_stages s ON s.id = a.request_stage_id AND s.status = 'ACTIVE' AND s.due_at < UTC_TIMESTAMP(3)
     JOIN approval_requests r ON r.id = s.request_id AND r.status = 'PENDING' AND r.campus_id = ?
     JOIN users ru ON ru.id = r.requested_by
     WHERE a.user_id = ? AND a.status = 'PENDING' ORDER BY s.due_at, r.id LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    [campusId, userId],
  );
  return rows;
}

// Requests the user sent: status is 'RETURNED' / 'PENDING' for a tab, or null for every state (My requests). Newest first.
export async function listSentBy(userId, campusId, status, { limit, offset }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT r.id AS request_id, r.request_no, r.document_type, r.subject_summary, r.requested_at, r.completed_at, r.status, r.current_stage_no,
            s.name AS stage_name, s.stage_type, s.due_at
     FROM approval_requests r
     LEFT JOIN approval_request_stages s ON s.request_id = r.id AND s.stage_no = r.current_stage_no
     WHERE r.campus_id = ? AND r.requested_by = ? AND (? IS NULL OR r.status = ?)
     ORDER BY r.requested_at DESC, r.id DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    [campusId, userId, status, status],
  );
  return rows;
}

export async function countSentBy(userId, campusId, status, conn = db) {
  const [[row]] = await conn.execute(
    "SELECT COUNT(*) AS n FROM approval_requests WHERE campus_id = ? AND requested_by = ? AND (? IS NULL OR status = ?)",
    [campusId, userId, status, status],
  );
  return Number(row.n);
}

// What the user already decided, newest first (the Decided by me tab).
export async function listDecidedBy(userId, campusId, { limit, offset }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id AS assignment_id, a.decided_at, r.id AS request_id, r.request_no, r.document_type, r.subject_summary, r.requested_at, r.status,
            s.name AS stage_name, s.stage_type, ru.display_name AS requested_by_name
     FROM approval_assignments a
     JOIN approval_request_stages s ON s.id = a.request_stage_id
     JOIN approval_requests r ON r.id = s.request_id AND r.campus_id = ?
     JOIN users ru ON ru.id = r.requested_by
     WHERE a.user_id = ? AND a.status = 'DECIDED' ORDER BY a.decided_at DESC, a.id DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    [campusId, userId],
  );
  return rows;
}

export async function countHeld(campusId, conn = db) {
  const [[row]] = await conn.execute(
    "SELECT COUNT(*) AS n FROM approval_request_stages s JOIN approval_requests r ON r.id = s.request_id AND r.status = 'PENDING' AND r.campus_id = ? WHERE s.status = 'HELD'",
    [campusId],
  );
  return Number(row.n);
}
