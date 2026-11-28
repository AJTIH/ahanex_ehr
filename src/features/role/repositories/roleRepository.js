import "server-only";
import { db } from "@/lib/db/mysql";

export async function listRoles(conn = db) {
  const [rows] = await conn.execute(
    `SELECT r.id, r.code, r.name, r.description, r.is_system, r.is_active,
            (SELECT COUNT(*) FROM role_permissions rp WHERE rp.role_id = r.id) AS permission_count,
            (SELECT COUNT(DISTINCT a.user_id) FROM user_role_assignments a WHERE a.role_id = r.id) AS user_count
       FROM roles r
      ORDER BY r.is_system DESC, r.name`,
  );
  return rows;
}

export async function getRole(id, conn = db) {
  const [rows] = await conn.execute(
    "SELECT id, code, name, description, is_system, is_active FROM roles WHERE id = ? LIMIT 1",
    [id],
  );
  return rows[0] ?? null;
}

export async function listPermissions(conn = db) {
  const [rows] = await conn.execute(
    "SELECT id, code, module, description FROM permissions ORDER BY module, code",
  );
  return rows;
}

export async function findRolePermissions(roleId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT p.id, p.code
       FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id
      WHERE rp.role_id = ?`,
    [roleId],
  );
  return rows;
}

export async function findPermissionsByIds(ids, conn = db) {
  if (!ids.length) return [];
  const [rows] = await conn.execute(
    `SELECT id, code FROM permissions WHERE id IN (${ids.map(() => "?").join(",")})`,
    ids,
  );
  return rows;
}

export async function insertRole(r, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO roles (code, name, description, is_system, created_by) VALUES (?, ?, ?, 0, ?)",
    [r.code, r.name, r.description ?? null, r.createdBy],
  );
  return result.insertId;
}

export async function updateRole(id, r, conn = db) {
  await conn.execute(
    "UPDATE roles SET name = ?, description = ?, is_active = ?, updated_by = ? WHERE id = ?",
    [r.name, r.description ?? null, r.isActive ? 1 : 0, r.updatedBy, id],
  );
}

export async function replacePermissions(roleId, permissionIds, conn = db) {
  await conn.execute("DELETE FROM role_permissions WHERE role_id = ?", [roleId]);
  if (!permissionIds.length) return;
  const placeholders = permissionIds.map(() => "(?, ?)").join(",");
  await conn.execute(
    `INSERT INTO role_permissions (role_id, permission_id) VALUES ${placeholders}`,
    permissionIds.flatMap((pid) => [roleId, pid]),
  );
}
