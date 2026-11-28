import "server-only";
import { db } from "@/lib/db/mysql";
import { dedupeKey } from "@/features/hr-master/import/clean";

const LIST_LIMIT = 500; // bounded list (rule 16); a campus has a handful of earn types
const COLUMNS = "id, campus_id, name, kind, is_active";

export async function listRows(campusId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM earn_types WHERE campus_id = ? ORDER BY name LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows;
}

export async function listActive(campusId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM earn_types WHERE campus_id = ? AND is_active = 1 ORDER BY name LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows;
}

export async function getRow(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM earn_types WHERE id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

// Locks the row until the caller's transaction ends (a pay head inserted meanwhile waits on its foreign key).
export async function getRowForUpdate(id, conn) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM earn_types WHERE id = ? LIMIT 1 FOR UPDATE`, [id]);
  return rows[0] ?? null;
}

// A name is a duplicate when it differs only by case, spaces or punctuation.
export async function findByName(campusId, name, conn = db) {
  const key = dedupeKey(name);
  const [rows] = await conn.execute(`SELECT id, name FROM earn_types WHERE campus_id = ? LIMIT ${LIST_LIMIT}`, [campusId]);
  const match = rows.find((row) => dedupeKey(row.name) === key);
  return match ? { id: match.id } : null;
}

// How many pay heads sit under the earn type (all of them, or only the active ones).
export async function countHeads(id, { onlyActive = false } = {}, conn = db) {
  const [[row]] = await conn.execute(`SELECT COUNT(*) AS n FROM pay_heads WHERE earn_type_id = ?${onlyActive ? " AND is_active = 1" : ""}`, [id]);
  return Number(row.n);
}

export async function insertRow(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO earn_types (campus_id, name, kind, created_by) VALUES (?, ?, ?, ?)", [d.campusId, d.name, d.kind, d.createdBy]);
  return result.insertId;
}

export async function updateRow(id, d, conn = db) {
  await conn.execute("UPDATE earn_types SET name = ?, kind = ?, is_active = ?, updated_by = ? WHERE id = ?", [d.name, d.kind, d.isActive ? 1 : 0, d.updatedBy, id]);
}
