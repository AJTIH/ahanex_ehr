import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. Per-user document rights (document_user_rights) and, below, one-time / time-limited grants.

export async function findRights(userId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT user_id, can_view, can_print, can_download, can_send_email, can_send_whatsapp FROM document_user_rights WHERE user_id = ?",
    [userId],
  );
  return rows[0] ?? null;
}

// Active users of a campus with their rights (users without a row show all-off). Bounded by LIMIT/OFFSET.
export async function listUsersWithRights({ campusId, q = "", limit, offset }, conn = db) {
  const like = `%${q}%`;
  const [rows] = await conn.execute(
    `SELECT u.id, u.username, u.display_name,
            COALESCE(r.can_view, 0) AS can_view, COALESCE(r.can_print, 0) AS can_print,
            COALESCE(r.can_download, 0) AS can_download, COALESCE(r.can_send_email, 0) AS can_send_email,
            COALESCE(r.can_send_whatsapp, 0) AS can_send_whatsapp
       FROM users u
       LEFT JOIN document_user_rights r ON r.user_id = u.id
      WHERE u.status = 'ACTIVE'
        AND EXISTS (SELECT 1 FROM user_role_assignments a WHERE a.user_id = u.id AND a.campus_id = ?)
        AND (u.username LIKE ? OR u.display_name LIKE ?)
      ORDER BY u.display_name, u.id
      LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    [campusId, like, like],
  );
  return rows;
}

export async function countUsersWithRights({ campusId, q = "" }, conn = db) {
  const like = `%${q}%`;
  const [[row]] = await conn.execute(
    `SELECT COUNT(*) AS total
       FROM users u
      WHERE u.status = 'ACTIVE'
        AND EXISTS (SELECT 1 FROM user_role_assignments a WHERE a.user_id = u.id AND a.campus_id = ?)
        AND (u.username LIKE ? OR u.display_name LIKE ?)`,
    [campusId, like, like],
  );
  return Number(row.total);
}

export async function userInCampus({ userId, campusId }, conn = db) {
  const [rows] = await conn.execute(
    "SELECT u.id FROM users u WHERE u.id = ? AND u.status = 'ACTIVE' AND EXISTS (SELECT 1 FROM user_role_assignments a WHERE a.user_id = u.id AND a.campus_id = ?)",
    [userId, campusId],
  );
  return rows.length === 1;
}

export async function upsertRights({ userId, rights, updatedBy }, conn = db) {
  await conn.execute(
    `INSERT INTO document_user_rights (user_id, can_view, can_print, can_download, can_send_email, can_send_whatsapp, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE can_view = VALUES(can_view), can_print = VALUES(can_print), can_download = VALUES(can_download),
       can_send_email = VALUES(can_send_email), can_send_whatsapp = VALUES(can_send_whatsapp), updated_by = VALUES(updated_by)`,
    [userId, rights.canView ? 1 : 0, rights.canPrint ? 1 : 0, rights.canDownload ? 1 : 0, rights.canSendEmail ? 1 : 0, rights.canSendWhatsapp ? 1 : 0, updatedBy],
  );
}

// ---- grants (document_access_grants) ----

export async function findDocument(documentId, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, is_secure, document_no FROM documents WHERE id = ?", [documentId]);
  return rows[0] ?? null;
}

// The document a stored file belongs to (through its version), or null for a file that is not a document's.
export async function findDocumentIdOfFile(fileId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT v.document_id
       FROM document_version_files f JOIN document_versions v ON v.id = f.document_version_id
      WHERE f.stored_file_id = ? LIMIT 1`,
    [fileId],
  );
  return rows[0] ? Number(rows[0].document_id) : null;
}

export async function findUserByUsername({ username, campusId }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT u.id, u.username, u.display_name FROM users u
      WHERE u.username = ? AND u.status = 'ACTIVE'
        AND EXISTS (SELECT 1 FROM user_role_assignments a WHERE a.user_id = u.id AND a.campus_id = ?)
      LIMIT 1`,
    [username, campusId],
  );
  return rows[0] ?? null;
}

export async function insertGrant({ documentId, userId, mode, expiresAt, grantedBy }, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO document_access_grants (document_id, user_id, mode, expires_at, granted_by) VALUES (?, ?, ?, ?, ?)",
    [documentId, userId, mode, expiresAt, grantedBy],
  );
  return result.insertId;
}

export async function findGrant(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, document_id, user_id, mode, used_at, revoked_at FROM document_access_grants WHERE id = ?", [id]);
  return rows[0] ?? null;
}

// Only a grant that is still live can be revoked; the stamp is the history.
export async function revokeGrant(id, conn = db) {
  const [result] = await conn.execute("UPDATE document_access_grants SET revoked_at = NOW(3) WHERE id = ? AND revoked_at IS NULL", [id]);
  return result.affectedRows === 1;
}

// Newest first, bounded.
export async function listGrants(documentId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT g.id, g.user_id, u.username, u.display_name, g.mode, g.expires_at, g.used_at, g.revoked_at, g.created_at,
            (g.revoked_at IS NULL AND ((g.mode = 'ONCE' AND g.used_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > NOW(3)))
                                   OR (g.mode = 'UNTIL' AND g.expires_at > NOW(3)))) AS is_live
       FROM document_access_grants g JOIN users u ON u.id = g.user_id
      WHERE g.document_id = ?
      ORDER BY g.id DESC
      LIMIT 100`,
    [documentId],
  );
  return rows;
}

// Atomic: for ONCE exactly one caller flips used_at (affectedRows 1); for UNTIL any live grant is enough and nothing
// is written (a read inside the caller's transaction). Returns true when the user may open the document now.
export async function consumeGrant({ documentId, userId }, conn = db) {
  const [onceResult] = await conn.execute(
    `UPDATE document_access_grants
        SET used_at = NOW(3)
      WHERE document_id = ? AND user_id = ? AND mode = 'ONCE' AND used_at IS NULL AND revoked_at IS NULL
        AND (expires_at IS NULL OR expires_at > NOW(3))
      ORDER BY id
      LIMIT 1`,
    [documentId, userId],
  );
  if (onceResult.affectedRows === 1) return true;
  const [rows] = await conn.execute(
    `SELECT id FROM document_access_grants
      WHERE document_id = ? AND user_id = ? AND mode = 'UNTIL' AND revoked_at IS NULL AND expires_at > NOW(3)
      LIMIT 1`,
    [documentId, userId],
  );
  return rows.length === 1;
}
