import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. Append-only log of document file views (document_view_log).

export async function insertView({ viewUuid, fileId, userId, sessionId, roleNames, ip, location, device, userAgent }, conn = db) {
  await conn.execute(
    `INSERT INTO document_view_log (view_uuid, file_id, user_id, session_id, role_names, ip, location, device, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [viewUuid, fileId, userId, sessionId, roleNames, ip, location, device, userAgent],
  );
}

// Which view a UUID on a leaked page belongs to.
export async function findByUuid(viewUuid, conn = db) {
  const [rows] = await conn.execute(
    `SELECT v.view_uuid, v.file_id, v.user_id, u.username, v.role_names, v.ip, v.location, v.device, v.created_at
       FROM document_view_log v JOIN users u ON u.id = v.user_id WHERE v.view_uuid = ?`,
    [viewUuid],
  );
  return rows[0] ?? null;
}

// Names of the active roles the user holds (the watermark's "role"), newest assignment last, bounded.
export async function findRoleNames(userId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT DISTINCT r.name FROM user_role_assignments a JOIN roles r ON r.id = a.role_id AND r.is_active = 1
      WHERE a.user_id = ? ORDER BY r.name LIMIT 5`,
    [userId],
  );
  return rows.map((row) => row.name);
}
