import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only for approval_delegations (migration 0064). delegationService is the one writer.

const COLUMNS = `d.id, d.campus_id, d.delegator_user_id, d.delegate_user_id, DATE_FORMAT(d.from_date, '%Y-%m-%d') AS from_date, DATE_FORMAT(d.to_date, '%Y-%m-%d') AS to_date,
  d.reason, d.is_active, dr.display_name AS delegator_name, de.display_name AS delegate_name`;
const FROM = "FROM approval_delegations d JOIN users dr ON dr.id = d.delegator_user_id JOIN users de ON de.id = d.delegate_user_id";

export async function insert(d, conn) {
  const [result] = await conn.execute(
    "INSERT INTO approval_delegations (campus_id, delegator_user_id, delegate_user_id, from_date, to_date, reason, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [d.campusId, d.delegatorUserId, d.delegateUserId, d.fromDate, d.toDate, d.reason, d.createdBy],
  );
  return Number(result.insertId);
}

export async function getForUpdate(id, conn) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE d.id = ? LIMIT 1 FOR UPDATE`, [id]);
  return rows[0] ?? null;
}

// A page of delegations: only the user's own (as delegator or delegate) unless `all`. Newest first. limit / offset are clamped integers.
export async function list(campusId, userId, { all, limit, offset }, conn = db) {
  const own = all ? "" : "AND (d.delegator_user_id = ? OR d.delegate_user_id = ?)";
  const params = all ? [campusId] : [campusId, userId, userId];
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE d.campus_id = ? ${own} ORDER BY d.to_date DESC, d.id DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`, params);
  return rows;
}

export async function count(campusId, userId, { all }, conn = db) {
  const own = all ? "" : "AND (d.delegator_user_id = ? OR d.delegate_user_id = ?)";
  const params = all ? [campusId] : [campusId, userId, userId];
  const [[row]] = await conn.execute(`SELECT COUNT(*) AS n FROM approval_delegations d WHERE d.campus_id = ? ${own}`, params);
  return Number(row.n);
}

// An active delegation of the same delegator that overlaps the period (one hand-over at a time).
export async function countOverlapping(delegatorUserId, fromDate, toDate, conn) {
  const [[row]] = await conn.execute(
    "SELECT COUNT(*) AS n FROM approval_delegations WHERE delegator_user_id = ? AND is_active = 1 AND from_date <= ? AND to_date >= ?",
    [delegatorUserId, toDate, fromDate],
  );
  return Number(row.n);
}

export async function end(id, conn) {
  await conn.execute("UPDATE approval_delegations SET is_active = 0 WHERE id = ?", [id]);
}

// The hand-overs in force on `day` for these delegators (people whose stage just opened).
export async function listInForce(delegatorUserIds, campusId, day, conn = db) {
  if (!delegatorUserIds.length) return [];
  const marks = delegatorUserIds.map(() => "?").join(",");
  const [rows] = await conn.execute(
    `SELECT id, delegator_user_id, delegate_user_id FROM approval_delegations
     WHERE campus_id = ? AND is_active = 1 AND from_date <= ? AND to_date >= ? AND delegator_user_id IN (${marks}) LIMIT 500`,
    [campusId, day, day, ...delegatorUserIds],
  );
  return rows;
}

// The delegator's PENDING assignments on ACTIVE stages of open requests: what a new hand-over reaches at once.
export async function listOpenAssignmentsOf(delegatorUserId, campusId, conn) {
  const [rows] = await conn.execute(
    `SELECT a.request_stage_id, r.id AS request_id, r.subject_employee_id, r.request_no, r.subject_summary
     FROM approval_assignments a JOIN approval_request_stages s ON s.id = a.request_stage_id AND s.status = 'ACTIVE'
     JOIN approval_requests r ON r.id = s.request_id AND r.status = 'PENDING' AND r.campus_id = ?
     WHERE a.user_id = ? AND a.status = 'PENDING' AND a.via_delegation_id IS NULL LIMIT 500`,
    [campusId, delegatorUserId],
  );
  return rows;
}

export async function cancelDelegatedAssignments(delegationId, conn) {
  await conn.execute("UPDATE approval_assignments SET status = 'CANCELLED' WHERE via_delegation_id = ? AND status = 'PENDING'", [delegationId]);
}
