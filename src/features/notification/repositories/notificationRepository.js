import "server-only";
import { db } from "@/lib/db/mysql";
import { pageWindow } from "@/lib/pagination";

// SQL only (rule 4) for the notifications table (migration 0057). The one owner is notificationService; other modules call the
// service, never this file. Every read and every write is limited to ONE user at ONE campus: a user only ever sees their own.

export async function insertNotification(n, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO notifications (campus_id, user_id, kind, title, body, href, source_module, source_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [n.campusId, n.userId, n.kind, n.title, n.body ?? null, n.href ?? null, n.source?.module ?? null, n.source?.id ?? null],
  );
  return Number(result.insertId);
}

// Whether a notification of this kind about this record (source) was written at or after `since` (a Date): lets a caller send a reminder at most once a day.
// Uses idx_notifications_source (migration 0082).
export async function existsSince({ campusId, kind, source, since }, conn = db) {
  const [rows] = await conn.execute(
    "SELECT 1 AS found FROM notifications WHERE campus_id = ? AND kind = ? AND source_module = ? AND source_id = ? AND created_at >= ? LIMIT 1",
    [campusId, kind, source.module, source.id, since],
  );
  return rows.length > 0;
}

const COLUMNS = "id, kind, title, body, href, read_at, created_at";

export async function listLatest(userId, campusId, limit, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM notifications WHERE user_id = ? AND campus_id = ? ORDER BY id DESC LIMIT ${Number(limit)}`, [userId, campusId]);
  return rows;
}

export async function countUnread(userId, campusId, conn = db) {
  const [[row]] = await conn.execute("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND campus_id = ? AND read_at IS NULL", [userId, campusId]);
  return Number(row.n);
}

export async function listPage(userId, campusId, { unreadOnly = false } = {}, page, conn = db) {
  const { limit, offset } = pageWindow(page);
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS} FROM notifications WHERE user_id = ? AND campus_id = ?${unreadOnly ? " AND read_at IS NULL" : ""} ORDER BY id DESC LIMIT ${limit} OFFSET ${offset}`,
    [userId, campusId],
  );
  return rows;
}

export async function countAll(userId, campusId, { unreadOnly = false } = {}, conn = db) {
  const [[row]] = await conn.execute(`SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND campus_id = ?${unreadOnly ? " AND read_at IS NULL" : ""}`, [userId, campusId]);
  return Number(row.n);
}

// Marks one of the user's own notifications read. Returns how many rows changed (0 = not theirs, unknown, or already read).
export async function markRead(userId, campusId, id, conn = db) {
  const [result] = await conn.execute("UPDATE notifications SET read_at = UTC_TIMESTAMP(3) WHERE id = ? AND user_id = ? AND campus_id = ? AND read_at IS NULL", [id, userId, campusId]);
  return result.affectedRows;
}

export async function exists(userId, campusId, id, conn = db) {
  const [rows] = await conn.execute("SELECT 1 AS ok FROM notifications WHERE id = ? AND user_id = ? AND campus_id = ? LIMIT 1", [id, userId, campusId]);
  return rows.length > 0;
}

export async function markAllRead(userId, campusId, conn = db) {
  const [result] = await conn.execute("UPDATE notifications SET read_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND campus_id = ? AND read_at IS NULL", [userId, campusId]);
  return result.affectedRows;
}

// The address an e-mail copy goes to (only an active account with an address).
export async function getMailAddress(userId, conn = db) {
  const [rows] = await conn.execute("SELECT email FROM users WHERE id = ? AND status = 'ACTIVE' AND email IS NOT NULL AND email <> '' LIMIT 1", [userId]);
  return rows[0]?.email ?? null;
}
