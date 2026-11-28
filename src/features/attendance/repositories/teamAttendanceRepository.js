import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only; no rules, no rights. The reads behind Team attendance (a head of department's view). Employees are identified by Emp No
// (employees.employee_no) only: the internal employments.emp_id is never selected.
const FOREVER = "CAST('9999-12-31' AS DATE)";
const DAY = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;
const marks = (n) => Array.from({ length: n }, () => "?").join(", ");
const likeEscape = (text) => text.replace(/[\\%_]/g, (c) => `\\${c}`);
const limitOf = (value, max) => Math.min(Math.max(Math.trunc(Number(value)) || 1, 1), max);
const offsetOf = (value) => Math.max(Math.trunc(Number(value)) || 0, 0);

// A HEAD row of department_approvers in force on `day` (the same rule the approval engine uses: not switched off, started, not ended).
const LIVE_HEAD = `a.approver_kind = 'HEAD' AND a.is_active = 1 AND a.effective_from <= ? AND (a.effective_to IS NULL OR a.effective_to >= ?)`;

// The ids of the departments (of the campus, active) the user is the head of on `day`:
//   - a live HEAD row names the user, or the department has no live HEAD row and departments.head_user_id is the user;
//   - a live HEAD row of a department points at "the HEAD of another department" (one hop) that the user heads by the rule above.
// Chains of pointers are refused when they are saved, so one hop is all there is.
export async function headedDepartmentIds(userId, campusId, day, conn = db) {
  const [direct] = await conn.execute(
    `SELECT d.id FROM departments d JOIN organizations o ON o.id = d.organization_id
      WHERE o.campus_id = ? AND d.is_active = 1
        AND (EXISTS (SELECT 1 FROM department_approvers a WHERE a.department_id = d.id AND ${LIVE_HEAD} AND a.user_id = ?)
             OR (d.head_user_id = ? AND NOT EXISTS (SELECT 1 FROM department_approvers a WHERE a.department_id = d.id AND ${LIVE_HEAD})))
      LIMIT 500`,
    [campusId, day, day, userId, userId, day, day],
  );
  const ids = new Set(direct.map((r) => Number(r.id)));
  if (ids.size === 0) return [];
  const [pointed] = await conn.execute(
    `SELECT DISTINCT d.id FROM departments d JOIN organizations o ON o.id = d.organization_id
       JOIN department_approvers a ON a.department_id = d.id AND ${LIVE_HEAD}
      WHERE o.campus_id = ? AND d.is_active = 1 AND a.source_department_id IN (${marks(ids.size)}) LIMIT 500`,
    [day, day, campusId, ...ids],
  );
  for (const r of pointed) ids.add(Number(r.id));
  return [...ids];
}

// The departments below the roots, with the roots themselves: active, same campus, at most 8 levels deep. One row a department (the shallowest depth).
export async function listDepartmentTree(campusId, rootIds, conn = db) {
  if (rootIds.length === 0) return [];
  const [rows] = await conn.execute(
    `WITH RECURSIVE tree (id, parent_id, depth) AS (
       SELECT d.id, d.parent_department_id, 0 FROM departments d JOIN organizations o ON o.id = d.organization_id
        WHERE d.id IN (${marks(rootIds.length)}) AND o.campus_id = ? AND d.is_active = 1
       UNION ALL
       SELECT c.id, c.parent_department_id, tree.depth + 1 FROM departments c JOIN tree ON c.parent_department_id = tree.id
        WHERE c.is_active = 1 AND tree.depth < 8
     )
     SELECT d.id, d.name, d.parent_department_id, d.organization_id, o.name AS organization_name, MIN(tree.depth) AS depth
       FROM tree JOIN departments d ON d.id = tree.id JOIN organizations o ON o.id = d.organization_id
      GROUP BY d.id, d.name, d.parent_department_id, d.organization_id, o.name
      ORDER BY d.name, d.id LIMIT 1000`,
    [...rootIds, campusId],
  );
  return rows.map(toDepartment);
}

const toDepartment = (r) => ({ id: Number(r.id), name: r.name, parentId: r.parent_department_id === null ? null : Number(r.parent_department_id), organizationId: Number(r.organization_id), organizationName: r.organization_name, depth: Number(r.depth ?? 0) });

// The departments (of the campus, active) a data scope covers, for the Attendance report: everything for a campus-wide scope; every department of the
// organizations of an ORGANIZATION scope; and, for a DEPARTMENT scope, the department and every one below it. One row each, by name.
export async function listScopedDepartments(campusId, scope, conn = db) {
  const found = new Map();
  if (scope.all || scope.organizationIds.length > 0) {
    const where = scope.all ? "1 = 1" : `d.organization_id IN (${marks(scope.organizationIds.length)})`;
    const [rows] = await conn.execute(
      `SELECT d.id, d.name, d.parent_department_id, d.organization_id, o.name AS organization_name FROM departments d JOIN organizations o ON o.id = d.organization_id
        WHERE o.campus_id = ? AND d.is_active = 1 AND ${where} ORDER BY d.name, d.id LIMIT 1000`,
      [campusId, ...(scope.all ? [] : scope.organizationIds)],
    );
    for (const row of rows) found.set(Number(row.id), toDepartment(row));
  }
  if (!scope.all && scope.departmentIds.length > 0) {
    for (const department of await listDepartmentTree(campusId, scope.departmentIds, conn)) if (!found.has(department.id)) found.set(department.id, department);
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
}

const PEOPLE_FROM = `FROM employments m
       JOIN persons p ON p.id = m.person_id
       JOIN employees e ON e.id = (SELECT x.id FROM employees x WHERE x.employment_id = m.id ORDER BY x.term_start DESC, x.id DESC LIMIT 1)`;

function peopleWhere(campusId, departmentIds, from, to, { search, employmentId }) {
  const params = [campusId, to, from, ...departmentIds, to, from];
  let sql = `m.campus_id = ? AND m.started_on <= ? AND COALESCE(m.ended_on, ${FOREVER}) >= ?
        AND EXISTS (SELECT 1 FROM employment_assignments a JOIN employees t ON t.id = a.employee_id
                     WHERE t.employment_id = m.id AND a.department_id IN (${marks(departmentIds.length)})
                       AND a.effective_from <= ? AND COALESCE(a.effective_to, ${FOREVER}) >= ?)`;
  if (employmentId) {
    sql += " AND m.id = ?";
    params.push(employmentId);
  }
  const text = String(search ?? "").trim();
  if (text) {
    sql += " AND (e.employee_no LIKE ? OR p.full_name LIKE ?)";
    params.push(`${likeEscape(text)}%`, `%${likeEscape(text)}%`);
  }
  return { sql, params };
}

const toPerson = (r) => ({
  employmentId: Number(r.employment_id),
  empNo: String(r.employee_no),
  fullName: r.full_name,
  organizationId: Number(r.organization_id),
  startedOn: r.started_on,
  endedOn: r.ended_on ?? null,
  departmentName: r.department_name ?? null,
});

// Employments assigned to any of the departments on some day of [from, to] while the employment is live, by Emp No, paged. `employmentId` limits it to one
// (the detail check: the row only comes back when the person is in one of the departments). Emp No, name and organization are the latest term's.
export async function listPeople(campusId, departmentIds, from, to, { search = "", limit = 20, offset = 0, employmentId = null, maxLimit = 100 } = {}, conn = db) {
  if (departmentIds.length === 0) return { rows: [], total: 0 };
  const where = peopleWhere(campusId, departmentIds, from, to, { search, employmentId });
  const [rows] = await conn.execute(
    `SELECT m.id AS employment_id, e.employee_no, p.full_name, e.organization_id, ${DAY("m.started_on")} AS started_on, ${DAY("m.ended_on")} AS ended_on,
            (SELECT d.name FROM employment_assignments a JOIN employees t ON t.id = a.employee_id JOIN departments d ON d.id = a.department_id
              WHERE t.employment_id = m.id AND a.department_id IN (${marks(departmentIds.length)}) AND a.effective_from <= ? AND COALESCE(a.effective_to, ${FOREVER}) >= ?
              ORDER BY a.effective_from DESC, a.id DESC LIMIT 1) AS department_name
       ${PEOPLE_FROM} WHERE ${where.sql}
      ORDER BY CAST(e.employee_no AS UNSIGNED), e.employee_no, m.id LIMIT ${limitOf(limit, maxLimit)} OFFSET ${offsetOf(offset)}`,
    [...departmentIds, to, from, ...where.params],
  );
  const [[count]] = await conn.execute(`SELECT COUNT(*) AS total ${PEOPLE_FROM} WHERE ${where.sql}`, where.params);
  return { rows: rows.map(toPerson), total: Number(count.total) };
}
