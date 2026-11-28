import "server-only";
import { db } from "@/lib/db/mysql";
import { dedupeKey } from "@/features/hr-master/import/clean";
import { TREATMENT_FLAGS } from "@/features/pay-head/constants/treatments";

const LIST_LIMIT = 1000; // bounded list (rule 16); a campus has tens of pay heads
const FLAG_COLUMNS = TREATMENT_FLAGS.map((flag) => `h.${flag.column}`).join(", ");
const COLUMNS = `h.id, h.campus_id, h.earn_type_id, t.name AS earn_type_name, t.kind, h.name, h.nature, ${FLAG_COLUMNS}, h.is_active`;
const FROM = "FROM pay_heads h JOIN earn_types t ON t.id = h.earn_type_id";

export async function listRows(campusId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE h.campus_id = ? ORDER BY t.name, h.name LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows;
}

export async function listActive(campusId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE h.campus_id = ? AND h.is_active = 1 ORDER BY t.name, h.name LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows;
}

export async function getRow(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE h.id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

// Locks the head row until the caller's transaction ends (a pay line inserted meanwhile waits on its foreign key).
export async function getRowForUpdate(id, conn) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE h.id = ? LIMIT 1 FOR UPDATE OF h`, [id]);
  return rows[0] ?? null;
}

// A name is a duplicate when it differs only by case, spaces or punctuation.
export async function findByName(campusId, name, conn = db) {
  const key = dedupeKey(name);
  const [rows] = await conn.execute(`SELECT id, name FROM pay_heads WHERE campus_id = ? LIMIT ${LIST_LIMIT}`, [campusId]);
  const match = rows.find((row) => dedupeKey(row.name) === key);
  return match ? { id: match.id } : null;
}

// The earn type a head is filed under, read here so the head service needs no right on the earn type screen.
export async function getEarnType(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, kind, is_active FROM earn_types WHERE id = ? LIMIT 1", [id]);
  return rows[0] ?? null;
}

// How many pay lines (not voided) use the head.
export async function countLines(id, conn = db) {
  const [[row]] = await conn.execute("SELECT COUNT(*) AS n FROM employee_pay_lines WHERE pay_head_id = ? AND voided_at IS NULL", [id]);
  return Number(row.n);
}

export async function insertRow(d, conn = db) {
  const columns = TREATMENT_FLAGS.map((flag) => flag.column);
  const [result] = await conn.execute(
    `INSERT INTO pay_heads (campus_id, earn_type_id, name, nature, ${columns.join(", ")}, created_by) VALUES (?, ?, ?, ?, ${columns.map(() => "?").join(", ")}, ?)`,
    [d.campusId, d.earnTypeId, d.name, d.nature, ...TREATMENT_FLAGS.map((flag) => (d[flag.key] ? 1 : 0)), d.createdBy],
  );
  return result.insertId;
}

export async function updateRow(id, d, conn = db) {
  const sets = TREATMENT_FLAGS.map((flag) => `${flag.column} = ?`);
  await conn.execute(`UPDATE pay_heads SET earn_type_id = ?, name = ?, nature = ?, ${sets.join(", ")}, is_active = ?, updated_by = ? WHERE id = ?`, [
    d.earnTypeId,
    d.name,
    d.nature,
    ...TREATMENT_FLAGS.map((flag) => (d[flag.key] ? 1 : 0)),
    d.isActive ? 1 : 0,
    d.updatedBy,
    id,
  ]);
}
