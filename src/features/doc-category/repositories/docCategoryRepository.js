import "server-only";
import { db } from "@/lib/db/mysql";

const TREE_LIMIT = 5000; // the whole tree is a few hundred rows; bounded all the same (rule 16)

const COLUMNS = "id, campus_id, parent_category_id, level_no, category_no, name, sort_order, is_active";

// Every category of the campus, parents before children, in display order.
export async function listTree(campusId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM document_categories WHERE campus_id = ? ORDER BY level_no, sort_order, name LIMIT ${TREE_LIMIT}`, [campusId]);
  return rows;
}

export async function getCategory(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM document_categories WHERE id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

// A name is unique among the children of one parent (parent_key is 0 for a master category).
export async function findSiblingByName(campusId, parentId, name, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM document_categories WHERE campus_id = ? AND parent_key = ? AND name = ? LIMIT 1", [campusId, parentId ?? 0, name]);
  return rows[0] ?? null;
}

// The children of one parent in display order, locked so two people reordering at once cannot cross over.
export async function listSiblingsForUpdate(campusId, parentId, conn) {
  const [rows] = await conn.execute("SELECT id, sort_order FROM document_categories WHERE campus_id = ? AND parent_key = ? ORDER BY sort_order, id FOR UPDATE", [campusId, parentId ?? 0]);
  return rows;
}

export async function insertCategory(d, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO document_categories (campus_id, parent_category_id, level_no, category_no, name, sort_order, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [d.campusId, d.parentId ?? null, d.levelNo, d.categoryNo ?? null, d.name, d.sortOrder, d.createdBy],
  );
  return result.insertId;
}

export async function updateCategory(id, d, conn = db) {
  await conn.execute("UPDATE document_categories SET name = ?, is_active = ?, updated_by = ? WHERE id = ?", [d.name, d.isActive ? 1 : 0, d.updatedBy, id]);
}

export async function setSortOrder(id, sortOrder, updatedBy, conn = db) {
  await conn.execute("UPDATE document_categories SET sort_order = ?, updated_by = ? WHERE id = ?", [sortOrder, updatedBy, id]);
}

// How many active children still depend on this category: used to refuse deactivating it while it is in use.
export async function countActiveChildren(id, conn = db) {
  const [[row]] = await conn.execute("SELECT COUNT(*) AS n FROM document_categories WHERE parent_category_id = ? AND is_active = 1", [id]);
  return Number(row.n);
}

// The active trusts and companies: their codes are the prefix shown in front of the category number.
export async function listEntityCodes(campusId, conn = db) {
  const [rows] = await conn.execute("SELECT code, name FROM legal_entities WHERE campus_id = ? AND is_active = 1 ORDER BY id LIMIT 100", [campusId]);
  return rows;
}
