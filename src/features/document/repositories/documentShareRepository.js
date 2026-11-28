import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. Who can receive a document link, and the record of what was sent.

export async function findDocument(documentId, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, is_secure, document_no, title FROM documents WHERE id = ?", [documentId]);
  return rows[0] ?? null;
}

// An active user of the campus together with the address / number on THEIR OWN record (never one typed by the sender).
export async function findRecipient({ userId, campusId }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT u.id, u.username, u.display_name, u.email, u.mobile
       FROM users u
      WHERE u.id = ? AND u.status = 'ACTIVE'
        AND EXISTS (SELECT 1 FROM user_role_assignments a WHERE a.user_id = u.id AND a.campus_id = ?)`,
    [userId, campusId],
  );
  return rows[0] ?? null;
}

// Does the user hold the permission for the WHOLE campus (what the Document module requires)?
export async function holdsCampusWide({ userId, campusId, code }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT 1
       FROM user_role_assignments a
       JOIN roles r ON r.id = a.role_id AND r.is_active = 1
       JOIN role_permissions rp ON rp.role_id = r.id
       JOIN permissions pm ON pm.id = rp.permission_id AND pm.code = ?
      WHERE a.user_id = ? AND a.campus_id = ? AND a.scope_type = 'CAMPUS'
      LIMIT 1`,
    [code, userId, campusId],
  );
  return rows.length > 0;
}

// Eligible recipients by name, bounded. The caller filters by permission afterwards.
export async function searchUsers({ campusId, q, excludeUserId, limit = 20 }, conn = db) {
  const like = `%${q}%`;
  const [rows] = await conn.execute(
    `SELECT u.id, u.username, u.display_name, (u.email IS NOT NULL AND u.email <> '') AS has_email, (u.mobile IS NOT NULL AND u.mobile <> '') AS has_mobile
       FROM users u
      WHERE u.status = 'ACTIVE' AND u.id <> ? AND (u.display_name LIKE ? OR u.username LIKE ?)
        AND EXISTS (SELECT 1 FROM user_role_assignments a WHERE a.user_id = u.id AND a.campus_id = ?)
      ORDER BY u.display_name LIMIT ${Number(limit)}`,
    [excludeUserId, like, like, campusId],
  );
  return rows;
}

export async function insertShare({ documentId, sentBy, recipientUserId, channel, status }, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO document_shares (document_id, sent_by, recipient_user_id, channel, status) VALUES (?, ?, ?, ?, ?)",
    [documentId, sentBy, recipientUserId, channel, status],
  );
  return result.insertId;
}
