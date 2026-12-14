import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. Lists are bounded (rule 16). Money stays text ("250.00"), never a float.
const LIST_LIMIT = 1000;

const mapCategory = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  groupId: Number(r.group_id),
  groupName: r.group_name,
  groupIsInvestigation: Boolean(Number(r.group_is_investigation)),
  code: r.code,
  name: r.name,
  isActive: Boolean(Number(r.is_active)),
});

const CATEGORY_SELECT = `SELECT c.id, c.campus_id, c.group_id, g.name AS group_name, c.code, c.name, c.is_active
       FROM procedure_categories c JOIN procedure_groups g ON g.id = c.group_id`;

export async function listCategories(campusId, conn = db) {
  const [rows] = await conn.execute(`${CATEGORY_SELECT} WHERE c.campus_id = ? ORDER BY g.name, c.name LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows.map(mapCategory);
}

export async function getCategory(id, conn = db) {
  const [rows] = await conn.execute(`${CATEGORY_SELECT} WHERE c.id = ? LIMIT 1`, [id]);
  return rows[0] ? mapCategory(rows[0]) : null;
}

export async function findCategoryByCode(campusId, code, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM procedure_categories WHERE campus_id = ? AND code = ? LIMIT 1", [campusId, code]);
  return rows[0] ? Number(rows[0].id) : null;
}

export async function findCategoryByName(groupId, name, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM procedure_categories WHERE group_id = ? AND name = ? LIMIT 1", [groupId, name]);
  return rows[0] ? Number(rows[0].id) : null;
}

export async function insertCategory(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO procedure_categories (campus_id, group_id, code, name, created_by) VALUES (?, ?, ?, ?, ?)", [
    d.campusId,
    d.groupId,
    d.code,
    d.name,
    d.createdBy,
  ]);
  return result.insertId;
}

export async function updateCategory(id, d, conn = db) {
  await conn.execute("UPDATE procedure_categories SET group_id = ?, code = ?, name = ?, is_active = ?, updated_by = ? WHERE id = ?", [
    d.groupId,
    d.code,
    d.name,
    d.isActive ? 1 : 0,
    d.updatedBy,
    id,
  ]);
}

export async function countActiveProceduresInCategory(categoryId, conn = db) {
  const [rows] = await conn.execute("SELECT COUNT(*) AS n FROM procedures WHERE category_id = ? AND is_active = 1", [categoryId]);
  return Number(rows[0].n);
}

export async function countProceduresInCategory(categoryId, conn = db) {
  const [rows] = await conn.execute("SELECT COUNT(*) AS n FROM procedures WHERE category_id = ?", [categoryId]);
  return Number(rows[0].n);
}

const mapProcedure = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  code: r.code,
  name: r.name,
  groupId: Number(r.group_id),
  groupName: r.group_name,
  groupIsInvestigation: Boolean(Number(r.group_is_investigation)),
  groupType: r.group_type ?? "PROCEDURE",
  categoryId: Number(r.category_id),
  categoryName: r.category_name,
  rate: String(r.rate),
  minAmount: String(r.min_amount),
  maxAmount: String(r.max_amount),
  isActive: Boolean(Number(r.is_active)),
});

const PROCEDURE_SELECT = `SELECT p.id, p.campus_id, p.code, p.name, p.group_id, g.name AS group_name, g.is_investigation AS group_is_investigation, g.group_type AS group_type, p.category_id, c.name AS category_name,
              p.rate, p.min_amount, p.max_amount, p.is_active
       FROM procedures p
       JOIN procedure_groups g ON g.id = p.group_id
       JOIN procedure_categories c ON c.id = p.category_id`;

export async function listProcedures(campusId, { activeOnly = false } = {}, conn = db) {
  const [rows] = await conn.execute(
    `${PROCEDURE_SELECT} WHERE p.campus_id = ? ${activeOnly ? "AND p.is_active = 1 AND c.is_active = 1 AND g.is_active = 1" : ""} ORDER BY p.name LIMIT ${LIST_LIMIT}`,
    [campusId],
  );
  return rows.map(mapProcedure);
}

export async function getProcedure(id, conn = db) {
  const [rows] = await conn.execute(`${PROCEDURE_SELECT} WHERE p.id = ? LIMIT 1`, [id]);
  return rows[0] ? mapProcedure(rows[0]) : null;
}

// Several procedures at once (the lines of a bill), locked so a rate cannot change while the bill is being saved.
export async function getProceduresForBill(campusId, ids, conn = db) {
  if (ids.length === 0) return [];
  const marks = ids.map(() => "?").join(",");
  const [rows] = await conn.execute(`${PROCEDURE_SELECT} WHERE p.campus_id = ? AND p.id IN (${marks}) FOR SHARE`, [campusId, ...ids]);
  return rows.map(mapProcedure);
}

export async function findProcedureByCode(campusId, code, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM procedures WHERE campus_id = ? AND code = ? LIMIT 1", [campusId, code]);
  return rows[0] ? Number(rows[0].id) : null;
}

export async function findProcedureByName(categoryId, name, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM procedures WHERE category_id = ? AND name = ? LIMIT 1", [categoryId, name]);
  return rows[0] ? Number(rows[0].id) : null;
}

export async function insertProcedure(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO procedures (campus_id, code, name, group_id, category_id, rate, min_amount, max_amount, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.code, d.name, d.groupId, d.categoryId, d.rate, d.minAmount, d.maxAmount, d.createdBy],
  );
  return result.insertId;
}

export async function updateProcedure(id, d, conn = db) {
  await conn.execute(
    `UPDATE procedures SET code = ?, name = ?, group_id = ?, category_id = ?, rate = ?, min_amount = ?, max_amount = ?, is_active = ?, updated_by = ? WHERE id = ?`,
    [d.code, d.name, d.groupId, d.categoryId, d.rate, d.minAmount, d.maxAmount, d.isActive ? 1 : 0, d.updatedBy, id],
  );
}
