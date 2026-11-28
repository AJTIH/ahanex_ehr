import "server-only";
import { db } from "@/lib/db/mysql";
import { dedupeKey } from "@/features/hr-master/import/clean";

const LIST_LIMIT = 500; // bounded list (rule 16); a campus has a handful of categories
const COLUMNS = "id, campus_id, name, stage, term_months, max_total_months, has_probation, is_pf_esi_eligible, is_active";

export async function listRows(campusId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM employment_categories WHERE campus_id = ? ORDER BY name LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows;
}

export async function getRow(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM employment_categories WHERE id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

// Locks the row until the caller's transaction ends (a concurrent term insert waits on its foreign key).
export async function getRowForUpdate(id, conn) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM employment_categories WHERE id = ? LIMIT 1 FOR UPDATE`, [id]);
  return rows[0] ?? null;
}

// Active categories of the given stages, for the term dialogs.
export async function listActiveByStages(campusId, stages, conn = db) {
  if (!stages.length) return [];
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS} FROM employment_categories WHERE campus_id = ? AND is_active = 1 AND stage IN (${stages.map(() => "?").join(", ")}) ORDER BY name LIMIT ${LIST_LIMIT}`,
    [campusId, ...stages],
  );
  return rows;
}

// A name is a duplicate when it differs only by case, spaces or punctuation.
export async function findByName(campusId, name, conn = db) {
  const key = dedupeKey(name);
  const [rows] = await conn.execute(`SELECT id, name FROM employment_categories WHERE campus_id = ? LIMIT ${LIST_LIMIT}`, [campusId]);
  const match = rows.find((row) => dedupeKey(row.name) === key);
  return match ? { id: match.id } : null;
}

// How many employee terms use the category (all of them, or only the ACTIVE ones).
export async function countTerms(id, { onlyActive = false } = {}, conn = db) {
  const [[row]] = await conn.execute(`SELECT COUNT(*) AS n FROM employees WHERE employment_category_id = ?${onlyActive ? " AND status = 'ACTIVE'" : ""}`, [id]);
  return Number(row.n);
}

export async function insertRow(d, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO employment_categories (campus_id, name, stage, term_months, max_total_months, has_probation, is_pf_esi_eligible, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [d.campusId, d.name, d.stage, d.termMonths, d.maxTotalMonths, d.hasProbation ? 1 : 0, d.isPfEsiEligible ? 1 : 0, d.createdBy],
  );
  return result.insertId;
}

export async function updateRow(id, d, conn = db) {
  await conn.execute(
    "UPDATE employment_categories SET name = ?, stage = ?, term_months = ?, max_total_months = ?, has_probation = ?, is_pf_esi_eligible = ?, is_active = ?, updated_by = ? WHERE id = ?",
    [d.name, d.stage, d.termMonths, d.maxTotalMonths, d.hasProbation ? 1 : 0, d.isPfEsiEligible ? 1 : 0, d.isActive ? 1 : 0, d.updatedBy, id],
  );
}
