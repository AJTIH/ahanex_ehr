import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only; no rules, no rights. Payroll's OWN reads of the department master (design-hr-payroll-by-department 4.7, final fix wave Ruling 14). They answer what
// Team attendance's listScopedDepartments / listDepartmentTree answer (the same row shape, the same caps) WITHOUT the "active departments only" filter, and
// every row carries `isActive`: a department closed at the end of October still pays its people for October, so payroll must still see it, list it and run it.
// Team attendance keeps its own reads (active only); nothing here changes them.
//   row: { id, name, parentId, organizationId, organizationName, depth, isActive }
const MAX_DEPARTMENTS = 1000; // the same cap as the attendance reads: one campus's departments always fit
const MAX_DEPTH = 8; // the same depth bound as the attendance tree read
const marks = (n) => Array.from({ length: n }, () => "?").join(", ");

// The reads ask for one row more than the cap. Payroll must never work from a silently shortened list (a department cut off by name would simply not be
// paid, listed or covered), so a campus that outgrows the cap makes the read fail loudly instead.
function withinCap(rows) {
  if (rows.length > MAX_DEPARTMENTS) throw new Error(`Payroll reads at most ${MAX_DEPARTMENTS} departments at a time and this scope covers more. The limit must be raised before payroll can be used.`);
  return rows;
}

const toDepartment = (r) => ({
  id: Number(r.id),
  name: r.name,
  parentId: r.parent_department_id === null ? null : Number(r.parent_department_id),
  organizationId: Number(r.organization_id),
  organizationName: r.organization_name,
  depth: Number(r.depth ?? 0),
  isActive: Boolean(Number(r.is_active)),
});

// The roots (departments of the campus) and every department below them, active or not, at most MAX_DEPTH levels deep. One row a department (the
// shallowest depth), by name. An id that is not a department of the campus is not a root (fails closed).
export async function listDepartmentTree(campusId, rootIds, conn = db) {
  if (rootIds.length === 0) return [];
  const [rows] = await conn.execute(
    `WITH RECURSIVE tree (id, parent_id, depth) AS (
       SELECT d.id, d.parent_department_id, 0 FROM departments d JOIN organizations o ON o.id = d.organization_id
        WHERE d.id IN (${marks(rootIds.length)}) AND o.campus_id = ?
       UNION ALL
       SELECT c.id, c.parent_department_id, tree.depth + 1 FROM departments c JOIN tree ON c.parent_department_id = tree.id
        WHERE tree.depth < ${MAX_DEPTH}
     )
     SELECT d.id, d.name, d.parent_department_id, d.organization_id, o.name AS organization_name, d.is_active, MIN(tree.depth) AS depth
       FROM tree JOIN departments d ON d.id = tree.id JOIN organizations o ON o.id = d.organization_id
      GROUP BY d.id, d.name, d.parent_department_id, d.organization_id, o.name, d.is_active
      ORDER BY d.name, d.id LIMIT ${MAX_DEPARTMENTS + 1}`,
    [...rootIds, campusId],
  );
  return withinCap(rows).map(toDepartment);
}

// The departments of the campus a data scope covers, active or not: everything for a campus-wide scope; every department of the organizations of an
// ORGANIZATION scope; and, for a DEPARTMENT scope, the department and every one below it (listDepartmentTree). One row each, by name.
//   scope  { all, organizationIds, departmentIds } (what requireScope / resolveScope return; `self` is ignored: a payroll run has no owner)
export async function listScopedDepartments(campusId, scope, conn = db) {
  const found = new Map();
  if (scope.all || scope.organizationIds.length > 0) {
    const where = scope.all ? "1 = 1" : `d.organization_id IN (${marks(scope.organizationIds.length)})`;
    const [rows] = await conn.execute(
      `SELECT d.id, d.name, d.parent_department_id, d.organization_id, o.name AS organization_name, d.is_active
         FROM departments d JOIN organizations o ON o.id = d.organization_id
        WHERE o.campus_id = ? AND ${where} ORDER BY d.name, d.id LIMIT ${MAX_DEPARTMENTS + 1}`,
      [campusId, ...(scope.all ? [] : scope.organizationIds)],
    );
    for (const row of withinCap(rows)) found.set(Number(row.id), toDepartment(row));
  }
  if (!scope.all && scope.departmentIds.length > 0) {
    for (const department of await listDepartmentTree(campusId, scope.departmentIds, conn)) if (!found.has(department.id)) found.set(department.id, department);
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
}
