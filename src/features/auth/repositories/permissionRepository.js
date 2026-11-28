import "server-only";
import { db } from "@/lib/db/mysql";

// Campuses the user is assigned to (any active role), for the campus switcher / default campus.
export async function findUserCampuses(userId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT DISTINCT p.id, p.code, p.name
       FROM user_role_assignments a
       JOIN roles r ON r.id = a.role_id AND r.is_active = 1
       JOIN campuses p ON p.id = a.campus_id AND p.is_active = 1
      WHERE a.user_id = ?
      ORDER BY p.name`,
    [userId],
  );
  return rows;
}

// Codes of the active roles the user holds at any campus (decides whether two-factor is required).
export async function findUserRoleCodes(userId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT DISTINCT r.code
       FROM user_role_assignments a
       JOIN roles r ON r.id = a.role_id AND r.is_active = 1
      WHERE a.user_id = ?`,
    [userId],
  );
  return rows.map((row) => row.code);
}

// Codes of the active roles held for the WHOLE campus (a scoped assignment does not count): who may change sensitive-data access.
export async function findCampusWideRoleCodes(userId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT DISTINCT r.code
       FROM user_role_assignments a
       JOIN roles r ON r.id = a.role_id AND r.is_active = 1
      WHERE a.user_id = ? AND a.scope_type = 'CAMPUS'`,
    [userId],
  );
  return rows.map((row) => row.code);
}

// One row per (campus, scope, permission code) the user holds through active roles. scope_type / scope_id say which part of
// the campus the assignment covers (CAMPUS = all of it); see src/lib/auth/scope.js.
export async function findUserPermissions(userId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT DISTINCT a.campus_id, a.scope_type, a.scope_id, pm.code
       FROM user_role_assignments a
       JOIN roles r ON r.id = a.role_id AND r.is_active = 1
       JOIN role_permissions rp ON rp.role_id = r.id
       JOIN permissions pm ON pm.id = rp.permission_id
      WHERE a.user_id = ?`,
    [userId],
  );
  return rows;
}
