import "server-only";
import { db } from "@/lib/db/mysql";

// department_approvers (migration 0055, owner decision OQ14): dated HEAD / INCHARGE per department - a named person or "the HEAD of
// another department" (one hop). SQL only; departmentApproverService is the one writer. Rows are ended (effective_to) or switched
// off (is_active = 0), never deleted. Dates are campus dates (DATE, no time).

const COLUMNS = `da.id, da.department_id, da.approver_kind, da.user_id, da.source_department_id, DATE_FORMAT(da.effective_from, '%Y-%m-%d') AS effective_from,
       DATE_FORMAT(da.effective_to, '%Y-%m-%d') AS effective_to, da.is_active, da.note, u.display_name AS user_name, u.status AS user_status,
       sd.name AS source_department_name, cu.display_name AS created_by_name, DATE_FORMAT(da.created_at, '%Y-%m-%d') AS created_on`;

const FROM = `FROM department_approvers da
       LEFT JOIN users u ON u.id = da.user_id
       LEFT JOIN departments sd ON sd.id = da.source_department_id
       LEFT JOIN users cu ON cu.id = da.created_by`;

// Every row of one department (history included), newest first. Bounded.
export async function listForDepartment(departmentId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE da.department_id = ? ORDER BY da.approver_kind, da.effective_from DESC, da.id DESC LIMIT 200`, [departmentId]);
  return rows;
}

// The rows of many departments that are not switched off and not ended before `day` (current and future ones); the overview board
// groups them. Bounded: a campus has a few hundred departments, each with a handful of rows.
export async function listLiveForDepartments(departmentIds, day, conn = db) {
  if (!departmentIds.length) return [];
  const marks = departmentIds.map(() => "?").join(",");
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS} ${FROM} WHERE da.department_id IN (${marks}) AND da.is_active = 1 AND (da.effective_to IS NULL OR da.effective_to >= ?)
     ORDER BY da.department_id, da.approver_kind, da.effective_from LIMIT 5000`,
    [...departmentIds, day],
  );
  return rows;
}

export async function getApprover(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE da.id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

// The department row, locked: every change to one department's approvers queues behind it (overlap checks are then safe).
export async function lockDepartment(id, conn) {
  const [rows] = await conn.execute(
    "SELECT d.id, d.organization_id, d.name, d.is_active, o.campus_id FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE d.id = ? FOR UPDATE",
    [id],
  );
  return rows[0] ?? null;
}

// Locks several departments in id order (a pointer locks both its department and the pointed-to one), so two changes that touch
// the same pair always queue in the same order and cannot deadlock.
export async function lockDepartments(ids, conn) {
  const list = [...new Set(ids.map(Number))].sort((a, b) => a - b);
  const [rows] = await conn.execute(
    `SELECT d.id, d.organization_id, d.name, d.is_active, o.campus_id FROM departments d JOIN organizations o ON o.id = d.organization_id
      WHERE d.id IN (${list.map(() => "?").join(", ")}) ORDER BY d.id FOR UPDATE`,
    list,
  );
  return rows;
}

export async function getDepartmentBrief(id, conn = db) {
  const [rows] = await conn.execute(
    "SELECT d.id, d.organization_id, d.name, d.is_active, o.campus_id FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE d.id = ? LIMIT 1",
    [id],
  );
  return rows[0] ?? null;
}

// Switched-on rows of one department and kind whose period overlaps [from, to] (to NULL = open-ended); optionally only one person's.
export async function countOverlapping({ departmentId, kind, from, to, userId = null, exceptId = null }, conn = db) {
  const parts = ["department_id = ?", "approver_kind = ?", "is_active = 1", "(effective_to IS NULL OR effective_to >= ?)"];
  const params = [departmentId, kind, from];
  if (to != null) {
    parts.push("effective_from <= ?");
    params.push(to);
  }
  if (userId != null) {
    parts.push("user_id = ?");
    params.push(userId);
  }
  if (exceptId != null) {
    parts.push("id <> ?");
    params.push(exceptId);
  }
  const [[row]] = await conn.execute(`SELECT COUNT(*) AS n FROM department_approvers WHERE ${parts.join(" AND ")}`, params);
  return Number(row.n);
}

// Pointer rows (switched on, not ended before `day`) of one department ("its HEAD is the head of another department").
export async function countHeadPointersOf(departmentId, day, conn = db) {
  const [[row]] = await conn.execute(
    "SELECT COUNT(*) AS n FROM department_approvers WHERE department_id = ? AND approver_kind = 'HEAD' AND source_department_id IS NOT NULL AND is_active = 1 AND (effective_to IS NULL OR effective_to >= ?)",
    [departmentId, day],
  );
  return Number(row.n);
}

// Rows of OTHER departments that point at this one (switched on, not ended before `day`).
export async function countPointersTo(departmentId, day, conn = db) {
  const [[row]] = await conn.execute(
    "SELECT COUNT(*) AS n FROM department_approvers WHERE source_department_id = ? AND is_active = 1 AND (effective_to IS NULL OR effective_to >= ?)",
    [departmentId, day],
  );
  return Number(row.n);
}

export async function insertApprover(a, conn) {
  const [result] = await conn.execute(
    `INSERT INTO department_approvers (department_id, approver_kind, user_id, source_department_id, effective_from, effective_to, note, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [a.departmentId, a.kind, a.userId ?? null, a.sourceDepartmentId ?? null, a.effectiveFrom, a.effectiveTo ?? null, a.note ?? null, a.userIdBy, a.userIdBy],
  );
  return Number(result.insertId);
}

export async function endApprover(id, effectiveTo, userId, conn) {
  await conn.execute("UPDATE department_approvers SET effective_to = ?, updated_by = ? WHERE id = ?", [effectiveTo, userId, id]);
}

export async function switchOffApprover(id, userId, conn) {
  await conn.execute("UPDATE department_approvers SET is_active = 0, updated_by = ? WHERE id = ?", [userId, id]);
}

// Active users who can be named (the same list as a department head; employees come with M6).
export async function listPeople(conn = db) {
  const [rows] = await conn.execute(`SELECT u.id, u.display_name, u.username,
            (SELECT e.employee_no FROM employees e WHERE e.person_id = u.person_id ORDER BY (e.status = 'ACTIVE') DESC, e.term_start DESC, e.id DESC LIMIT 1) AS employee_no
       FROM users u WHERE u.status = 'ACTIVE' ORDER BY u.display_name LIMIT 500`);
  return rows;
}

// The user, and whether they belong to the campus: they hold a role there, or are linked to an employee (person) of it.
export async function getUser(id, conn = db, campusId = null) {
  const [rows] = await conn.execute(
    `SELECT u.id, u.display_name, u.status,
            ${campusId == null ? "1" : "(EXISTS (SELECT 1 FROM user_role_assignments a WHERE a.user_id = u.id AND a.campus_id = ?) OR EXISTS (SELECT 1 FROM persons p WHERE p.id = u.person_id AND p.campus_id = ?))"} AS at_campus
       FROM users u WHERE u.id = ? LIMIT 1`,
    campusId == null ? [id] : [campusId, campusId, id],
  );
  return rows[0] ?? null;
}

export async function listCampusDepartments(campusId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT d.id, d.name, o.name AS organization_name FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE o.campus_id = ? AND d.is_active = 1 ORDER BY o.name, d.name LIMIT 1000",
    [campusId],
  );
  return rows;
}
