import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. One row per field of the profile checklist, per campus (migration 0060).
const COLUMNS = "id, field_code, label, section, doctor_only, counts, level_no, sort_order";

export async function listByCampus(campusId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM profile_completion_fields WHERE campus_id = ? ORDER BY sort_order, id`, [campusId]);
  return rows;
}

export async function getByCode(campusId, fieldCode, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM profile_completion_fields WHERE campus_id = ? AND field_code = ? LIMIT 1`, [campusId, fieldCode]);
  return rows[0] ?? null;
}

// level 0 = not required, 1 = mandatory (Level 1), 2 = full profile (Level 2). `counts` stays in step: it is "level > 0".
export async function setLevel(campusId, fieldCode, level, userId, conn = db) {
  const [result] = await conn.execute("UPDATE profile_completion_fields SET level_no = ?, counts = ?, updated_by = ? WHERE campus_id = ? AND field_code = ?", [level, level > 0 ? 1 : 0, userId ?? null, campusId, fieldCode]);
  return result.affectedRows === 1;
}
