import "server-only";
import { db } from "@/lib/db/mysql";

const ORG_COLUMNS = "o.id, o.campus_id, o.code, o.name, o.is_active";

// `where` is { sql, params } from scopeSql(); the list is always limited to one campus (the actor's).
export async function listOrganizations(where, campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${ORG_COLUMNS} FROM organizations o WHERE o.campus_id = ? AND ${where.sql} ORDER BY o.id`,
    [campusId, ...where.params],
  );
  return rows;
}

export async function getOrganization(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${ORG_COLUMNS} FROM organizations o WHERE o.id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export async function findOrganizationByName(campusId, name, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM organizations WHERE campus_id = ? AND name = ? LIMIT 1", [campusId, name]);
  return rows[0] ?? null;
}

export async function updateOrganization(id, o, conn = db) {
  await conn.execute("UPDATE organizations SET name = ?, is_active = ?, updated_by = ? WHERE id = ?", [o.name, o.isActive ? 1 : 0, o.updatedBy, id]);
}

// What still depends on an organization: used to refuse deactivating it while it is in use.
export async function countActiveDependents(id, conn = db) {
  const [[d]] = await conn.execute("SELECT COUNT(*) AS n FROM departments WHERE organization_id = ? AND is_active = 1", [id]);
  const [[g]] = await conn.execute("SELECT COUNT(*) AS n FROM designations WHERE organization_id = ? AND is_active = 1", [id]);
  const [[b]] = await conn.execute("SELECT COUNT(*) AS n FROM buildings WHERE organization_id = ? AND is_active = 1", [id]);
  return { departments: Number(d.n), designations: Number(g.n), buildings: Number(b.n) };
}

export async function getCampus(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, code, name, timezone, gstin, state_code, is_active FROM campuses WHERE id = ? LIMIT 1", [id]);
  return rows[0] ?? null;
}

// gstin / state_code: the clinic's own GST registration (blank = NULL).
export async function updateCampus(id, c, conn = db) {
  await conn.execute("UPDATE campuses SET name = ?, timezone = ?, gstin = ?, state_code = ?, updated_by = ? WHERE id = ?", [
    c.name,
    c.timezone,
    c.gstin ?? null,
    c.stateCode ?? null,
    c.updatedBy,
    id,
  ]);
}
