import "server-only";
import { db } from "@/lib/db/mysql";
import { dedupeKey } from "@/features/hr-master/import/clean";

const LIST_LIMIT = 500; // bounded list (rule 16); a campus has a handful of levels
const COLUMNS = "id, campus_id, name, level_rank, is_active";

export async function listRows(campusId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM seniority_levels WHERE campus_id = ? ORDER BY level_rank LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows;
}

export async function getRow(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM seniority_levels WHERE id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

// Locks the row until the caller's transaction ends, so the checks that follow cannot go stale.
export async function getRowForUpdate(id, conn) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM seniority_levels WHERE id = ? LIMIT 1 FOR UPDATE`, [id]);
  return rows[0] ?? null;
}

// Reads the row with a SHARED lock until the caller's transaction ends: a designation being saved holds it, so a level cannot be
// deactivated in between (the deactivation locks the row FOR UPDATE and so waits, then counts the designation).
export async function getRowForShare(id, conn) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM seniority_levels WHERE id = ? LIMIT 1 FOR SHARE`, [id]);
  return rows[0] ?? null;
}

// Active levels in rank order, for the designation form and for rules that compare ranks.
export async function listActive(campusId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM seniority_levels WHERE campus_id = ? AND is_active = 1 ORDER BY level_rank LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows;
}

// A name is a duplicate when it differs only by case, spaces or punctuation.
export async function findByName(campusId, name, conn = db) {
  const key = dedupeKey(name);
  const [rows] = await conn.execute(`SELECT id, name FROM seniority_levels WHERE campus_id = ? LIMIT ${LIST_LIMIT}`, [campusId]);
  const match = rows.find((row) => dedupeKey(row.name) === key);
  return match ? { id: match.id } : null;
}

export async function findByRank(campusId, levelRank, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM seniority_levels WHERE campus_id = ? AND level_rank = ? LIMIT 1", [campusId, levelRank]);
  return rows[0] ?? null;
}

// How many designations use the level (all of them, or only the active ones).
export async function countDesignations(id, { onlyActive = false } = {}, conn = db) {
  const [[row]] = await conn.execute(`SELECT COUNT(*) AS n FROM designations WHERE seniority_level_id = ?${onlyActive ? " AND is_active = 1" : ""}`, [id]);
  return Number(row.n);
}

export async function insertRow(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO seniority_levels (campus_id, name, level_rank, created_by) VALUES (?, ?, ?, ?)", [d.campusId, d.name, d.levelRank, d.createdBy]);
  return result.insertId;
}

export async function updateRow(id, d, conn = db) {
  await conn.execute("UPDATE seniority_levels SET name = ?, level_rank = ?, is_active = ?, updated_by = ? WHERE id = ?", [d.name, d.levelRank, d.isActive ? 1 : 0, d.updatedBy, id]);
}
