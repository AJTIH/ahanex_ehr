import "server-only";
import { db } from "@/lib/db/mysql";

const LIST_LIMIT = 1000; // a campus has hundreds of departments at most; the list is bounded (rule 16)

const COLUMNS = `d.id, d.organization_id, o.campus_id, o.name AS organization_name, d.parent_department_id, p.name AS parent_name,
       d.code, d.name, d.description, d.cost_centre, d.is_store, d.is_pharmacy, d.head_user_id, u.display_name AS head_name, d.is_active`;

const FROM = `FROM departments d
       JOIN organizations o ON o.id = d.organization_id
       LEFT JOIN departments p ON p.id = d.parent_department_id
       LEFT JOIN users u ON u.id = d.head_user_id`;

// `where` is { sql, params } from scopeSql(): the list is limited to what the user's scope covers, in SQL, and always to
// one campus (the actor's).
export async function listDepartments(where, campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS},
            (SELECT COUNT(*) FROM departments c WHERE c.parent_department_id = d.id AND c.is_active = 1) AS active_child_count
       ${FROM}
      WHERE o.campus_id = ? AND ${where.sql}
      ORDER BY o.id, d.name
      LIMIT ${LIST_LIMIT}`,
    [campusId, ...where.params],
  );
  return rows;
}

export async function getDepartment(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE d.id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export async function insertDepartment(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO departments (organization_id, parent_department_id, code, name, description, cost_centre, is_store, is_pharmacy, head_user_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.organizationId, d.parentDepartmentId ?? null, d.code, d.name, d.description ?? null, d.costCentre ?? null, d.isStore ? 1 : 0, d.isPharmacy ? 1 : 0, d.headUserId ?? null, d.createdBy],
  );
  return result.insertId;
}

export async function updateDepartment(id, d, conn = db) {
  await conn.execute(
    `UPDATE departments
        SET name = ?, description = ?, cost_centre = ?, is_store = ?, is_pharmacy = ?, parent_department_id = ?, head_user_id = ?, is_active = ?, updated_by = ?
      WHERE id = ?`,
    [d.name, d.description ?? null, d.costCentre ?? null, d.isStore ? 1 : 0, d.isPharmacy ? 1 : 0, d.parentDepartmentId ?? null, d.headUserId ?? null, d.isActive ? 1 : 0, d.updatedBy, id],
  );
}

export async function countActiveChildren(id, conn = db) {
  const [[row]] = await conn.execute(
    "SELECT COUNT(*) AS n FROM departments WHERE parent_department_id = ? AND is_active = 1",
    [id],
  );
  return Number(row.n);
}

// Walks one step up the tree; the service repeats it to refuse a loop (a department under its own descendant).
export async function getParentId(id, conn = db) {
  const [rows] = await conn.execute("SELECT parent_department_id FROM departments WHERE id = ? LIMIT 1", [id]);
  return rows[0]?.parent_department_id == null ? null : Number(rows[0].parent_department_id);
}

export async function getOrganization(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, code, name, is_active FROM organizations WHERE id = ? LIMIT 1", [id]);
  return rows[0] ?? null;
}

export async function listOrganizations(campusId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT id, campus_id, code, name FROM organizations WHERE campus_id = ? AND is_active = 1 ORDER BY id",
    [campusId],
  );
  return rows;
}

export async function getUser(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, display_name, status FROM users WHERE id = ? LIMIT 1", [id]);
  return rows[0] ?? null;
}

// People who can be named as a department head: active login users (employees come with M6).
export async function listHeadCandidates(conn = db) {
  const [rows] = await conn.execute(
    "SELECT id, display_name, username FROM users WHERE status = 'ACTIVE' ORDER BY display_name LIMIT 500",
  );
  return rows;
}

// True when the department is named in the store map (store_module_map): a store that serves a module cannot stop being a store / pharmacy.
export async function isInStoreMap(id, conn = db) {
  const [[row]] = await conn.execute("SELECT COUNT(*) AS n FROM store_module_map WHERE department_id = ?", [id]);
  return Number(row.n) > 0;
}
