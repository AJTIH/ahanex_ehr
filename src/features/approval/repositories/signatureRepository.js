import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only for approval_signatures (migration 0064). signatureService is the one writer; the image is a file of the shared file engine.

const like = (search) => `%${String(search).replace(/[\%_]/g, "\$&")}%`;

// A page of active people with their current signature (if any). Bounded; limit / offset are clamped integers.
export async function listPeople(campusId, { search, limit, offset }, conn = db) {
  const where = ["u.status = 'ACTIVE'", "(EXISTS (SELECT 1 FROM user_role_assignments a WHERE a.user_id = u.id AND a.campus_id = ?) OR EXISTS (SELECT 1 FROM persons p WHERE p.id = u.person_id AND p.campus_id = ?))"];
  const params = [campusId, campusId];
  if (search) { where.push("(u.display_name LIKE ? OR u.username LIKE ?)"); params.push(like(search), like(search)); }
  const [rows] = await conn.execute(
    `SELECT u.id, u.display_name, u.username, s.id AS signature_id, s.created_at AS signed_at
     FROM users u LEFT JOIN approval_signatures s ON s.user_id = u.id AND s.campus_id = ? AND s.is_active = 1
     WHERE ${where.join(" AND ")} ORDER BY u.display_name LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    [campusId, ...params],
  );
  return rows;
}

export async function countPeople(campusId, { search }, conn = db) {
  const where = ["u.status = 'ACTIVE'", "(EXISTS (SELECT 1 FROM user_role_assignments a WHERE a.user_id = u.id AND a.campus_id = ?) OR EXISTS (SELECT 1 FROM persons p WHERE p.id = u.person_id AND p.campus_id = ?))"];
  const params = [campusId, campusId];
  if (search) { where.push("(u.display_name LIKE ? OR u.username LIKE ?)"); params.push(like(search), like(search)); }
  const [[row]] = await conn.execute(`SELECT COUNT(*) AS n FROM users u WHERE ${where.join(" AND ")}`, params);
  return Number(row.n);
}

export async function getActive(campusId, userId, conn = db) {
  const [rows] = await conn.execute("SELECT id, user_id, stored_file_id FROM approval_signatures WHERE campus_id = ? AND user_id = ? AND is_active = 1 LIMIT 1", [campusId, userId]);
  return rows[0] ?? null;
}

export async function deactivateActive(campusId, userId, conn) {
  await conn.execute("UPDATE approval_signatures SET is_active = 0 WHERE campus_id = ? AND user_id = ? AND is_active = 1", [campusId, userId]);
}

export async function insert(s, conn) {
  const [result] = await conn.execute("INSERT INTO approval_signatures (campus_id, user_id, stored_file_id, created_by) VALUES (?, ?, ?, ?)", [s.campusId, s.userId, s.fileId, s.createdBy]);
  return Number(result.insertId);
}
