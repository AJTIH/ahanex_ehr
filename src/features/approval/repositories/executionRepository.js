import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only for approval_executions (migration 0063): what happened once a request was approved. executionService is the one writer.

export async function getByRequest(requestId, conn = db) {
  const [rows] = await conn.execute("SELECT id, request_id, status, attempts, last_error FROM approval_executions WHERE request_id = ? LIMIT 1", [requestId]);
  return rows[0] ?? null;
}

export async function getById(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, request_id, status, attempts, last_error FROM approval_executions WHERE id = ? LIMIT 1", [id]);
  return rows[0] ?? null;
}

export async function getForUpdate(id, conn) {
  const [rows] = await conn.execute("SELECT id, request_id, status, attempts, last_error FROM approval_executions WHERE id = ? LIMIT 1 FOR UPDATE", [id]);
  return rows[0] ?? null;
}

export async function markDone(id, conn) {
  await conn.execute("UPDATE approval_executions SET status = 'DONE', attempts = attempts + 1, last_error = NULL, finished_at = CURRENT_TIMESTAMP(3) WHERE id = ?", [id]);
}

export async function markFailed(id, message, conn) {
  await conn.execute("UPDATE approval_executions SET status = 'FAILED', attempts = attempts + 1, last_error = ?, finished_at = CURRENT_TIMESTAMP(3) WHERE id = ?", [String(message).slice(0, 500), id]);
}

// A page of the campus's executions that did not finish (newest first). limit / offset are clamped integers.
export async function listFailed(campusId, { limit, offset }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT x.id, x.request_id, x.attempts, x.last_error, x.finished_at, r.request_no, r.document_type, r.subject_summary
     FROM approval_executions x JOIN approval_requests r ON r.id = x.request_id
     WHERE r.campus_id = ? AND x.status = 'FAILED' ORDER BY x.finished_at DESC, x.id DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    [campusId],
  );
  return rows;
}

export async function countFailed(campusId, conn = db) {
  const [[row]] = await conn.execute("SELECT COUNT(*) AS n FROM approval_executions x JOIN approval_requests r ON r.id = x.request_id WHERE r.campus_id = ? AND x.status = 'FAILED'", [campusId]);
  return Number(row.n);
}
