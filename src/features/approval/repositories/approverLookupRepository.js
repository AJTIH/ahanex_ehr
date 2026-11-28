import "server-only";
import { db } from "@/lib/db/mysql";

// The lookups the approver resolver needs (rules/approver-resolver.js). Read-only; department_approvers is written by departmentApproverService.

// department_approvers rows of one kind in force on `day` (not switched off, started, not ended).
export async function liveRows(departmentId, kind, day, conn = db) {
  const [rows] = await conn.execute(
    `SELECT user_id, source_department_id FROM department_approvers
     WHERE department_id = ? AND approver_kind = ? AND is_active = 1 AND effective_from <= ? AND (effective_to IS NULL OR effective_to >= ?)
     ORDER BY effective_from, id LIMIT 50`,
    [departmentId, kind, day, day],
  );
  return rows.map((r) => ({ userId: r.user_id == null ? null : Number(r.user_id), sourceDepartmentId: r.source_department_id == null ? null : Number(r.source_department_id) }));
}

// The head set on the department record itself (used when the department has no HEAD row).
export async function departmentHeadUser(departmentId, conn = db) {
  const [rows] = await conn.execute("SELECT head_user_id FROM departments WHERE id = ? LIMIT 1", [departmentId]);
  return rows[0]?.head_user_id == null ? null : Number(rows[0].head_user_id);
}

// Active users who hold the role at the campus.
export async function roleUsers(roleId, campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT DISTINCT u.id FROM users u JOIN user_role_assignments a ON a.user_id = u.id
     WHERE a.role_id = ? AND a.campus_id = ? AND u.status = 'ACTIVE' LIMIT 500`,
    [roleId, campusId],
  );
  return rows.map((r) => Number(r.id));
}

// The user is active and belongs to the campus: holds a role there, or is linked to an employee (person) of it.
export async function activeUserAtCampus(userId, campusId, conn = db) {
  const [[row]] = await conn.execute(
    "SELECT COUNT(*) AS n FROM users u WHERE u.id = ? AND u.status = 'ACTIVE' AND (EXISTS (SELECT 1 FROM user_role_assignments a WHERE a.user_id = u.id AND a.campus_id = ?) OR EXISTS (SELECT 1 FROM persons p WHERE p.id = u.person_id AND p.campus_id = ?))",
    [userId, campusId, campusId],
  );
  return Number(row.n) > 0;
}

// Active people who can sign in at the campus (for the pickers of delegations and reassignments). Bounded.
export async function listActivePeople(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT u.id, u.display_name, u.username FROM users u
     WHERE u.status = 'ACTIVE' AND (EXISTS (SELECT 1 FROM user_role_assignments a WHERE a.user_id = u.id AND a.campus_id = ?) OR EXISTS (SELECT 1 FROM persons p WHERE p.id = u.person_id AND p.campus_id = ?))
     ORDER BY u.display_name LIMIT 500`,
    [campusId, campusId],
  );
  return rows;
}
