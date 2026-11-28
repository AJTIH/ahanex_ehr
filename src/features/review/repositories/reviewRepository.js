import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. The access review: one row per (user, role assignment) so a reviewer sees exactly who holds which role, where
// and for which part of the campus. A user with no role still gets one row (role empty) - those are the ones to look at.
// password_hash and every secret stay out of the select.
const FROM = `
  FROM users u
  LEFT JOIN user_role_assignments a ON a.user_id = u.id
  LEFT JOIN roles r ON r.id = a.role_id
  LEFT JOIN campuses p ON p.id = a.campus_id
  LEFT JOIN organizations o ON a.scope_type = 'ORGANIZATION' AND o.id = a.scope_id
  LEFT JOIN departments d ON a.scope_type = 'DEPARTMENT' AND d.id = a.scope_id`;

function where({ role, status, q }) {
  const clauses = ["1 = 1"];
  const params = [];
  if (status) {
    clauses.push("u.status = ?");
    params.push(status);
  }
  if (role === "NONE") clauses.push("a.id IS NULL");
  else if (role) {
    clauses.push("r.code = ?");
    params.push(role);
  }
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    clauses.push("(u.username LIKE ? OR u.display_name LIKE ?)");
    params.push(like, like);
  }
  return { sql: clauses.join(" AND "), params };
}

// limit / offset are integers made by pageWindow(), inlined because mysql2 prepared statements reject a bound LIMIT.
export async function listRows(filters, { limit, offset }, conn = db) {
  const { sql, params } = where(filters);
  const [rows] = await conn.execute(
    `SELECT u.id AS user_id, u.username, u.display_name, u.status, u.last_login_at,
            (u.locked_until IS NOT NULL AND u.locked_until > NOW(3)) AS is_locked,
            u.mfa_required, u.mfa_disabled, u.otp_enabled, u.sensitive_access,
            a.id AS assignment_id, r.code AS role_code, r.name AS role_name, r.is_active AS role_active,
            a.scope_type, a.scope_id, p.name AS campus_name,
            CASE a.scope_type WHEN 'ORGANIZATION' THEN o.name WHEN 'DEPARTMENT' THEN d.name END AS scope_name
     ${FROM}
      WHERE ${sql}
      ORDER BY u.username, r.name, FIELD(a.scope_type, 'CAMPUS', 'ORGANIZATION', 'DEPARTMENT', 'SELF'), a.id
      LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    params,
  );
  return rows;
}

export async function countRows(filters, conn = db) {
  const { sql, params } = where(filters);
  const [rows] = await conn.execute(`SELECT COUNT(*) AS n ${FROM} WHERE ${sql}`, params);
  return Number(rows[0].n);
}

// The headline numbers over every user (not just the page): what a reviewer checks first.
export async function summary(conn = db) {
  const [rows] = await conn.execute(
    `SELECT COUNT(*) AS users,
            SUM(u.status = 'ACTIVE') AS active,
            SUM(u.status = 'LOCKED') AS locked,
            SUM(u.status = 'DISABLED') AS disabled,
            SUM(u.last_login_at IS NULL) AS never_signed_in,
            SUM(u.otp_enabled = 1) AS otp_on,
            SUM(u.sensitive_access = 1) AS sensitive_on,
            SUM(NOT EXISTS (SELECT 1 FROM user_role_assignments x WHERE x.user_id = u.id)) AS no_role,
            SUM(EXISTS (SELECT 1 FROM user_role_assignments x JOIN roles rr ON rr.id = x.role_id
                         WHERE x.user_id = u.id AND rr.code = 'SUPER_ADMIN' AND rr.is_active = 1 AND x.scope_type = 'CAMPUS')) AS super_admins
       FROM users u`,
  );
  return rows[0];
}

export async function listRoleOptions(conn = db) {
  const [rows] = await conn.execute("SELECT code, name FROM roles ORDER BY name");
  return rows;
}
