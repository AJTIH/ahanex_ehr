import { arrange, subtreeIds } from "@/features/attendance/services/teamAttendanceCore";

// The data-scope rule of payroll (design-hr-payroll-by-department 4.7). A run is one department and one month, so "may this actor see or run it" is "is the
// department inside what the actor's scope covers". scopeAllows matches the EXACT department only; this rule adds the child departments, the way Team
// attendance already treats a department scope (a Nursing scope covers Nursing and the wards below it). Pure: no I/O.
//
//   scope       { all, organizationIds, departmentIds }  (what resolveScope / requireScope return; any other key, such as `self`, is ignored)
//   department  { id, organizationId }
//   ordered     the departments the scope can reach, depth-first ([{ id, depth, organizationId, ... }], see arrange() in teamAttendanceCore.js)
//
// Fails closed: no scope, no department, an id that is not a number, or a department that is not in `ordered` (and not covered by `all` or by its
// organization) is NOT covered.

const organizationCovers = (scope, department) =>
  department.organizationId != null && (scope.organizationIds ?? []).some((id) => Number(id) === Number(department.organizationId));

// true: scope.all, or the department's organization is in scope.organizationIds, or the department is in the subtree of one of scope.departmentIds.
export function departmentInScope(scope, department, ordered) {
  if (!scope || !department) return false;
  if (scope.all) return true;
  if (organizationCovers(scope, department)) return true;
  const departmentId = Number(department.id);
  if (!Number.isInteger(departmentId)) return false;
  const list = Array.isArray(ordered) ? ordered : [];
  return (scope.departmentIds ?? []).some((rootId) => subtreeIds(list, Number(rootId)).includes(departmentId));
}

// Does answering departmentInScope need the department tree at all? Not for a campus-wide scope or an organization that already covers the department, and
// not for a scope with no department entry: the services skip the read in those cases (the common ones).
export function needsDepartmentTree(scope, department) {
  if (!scope || !department || scope.all) return false;
  return !organizationCovers(scope, department) && (scope.departmentIds ?? []).length > 0;
}

// arrange() (depth-first, children indented by `depth`) that keeps each department's `isActive` (arrange drops it). Payroll's department reads
// (payrollDepartmentRepository) return inactive departments too (a department closed at the end of a month still pays that month); a row without the flag
// counts as active. -> [{ id, name, organizationId, organizationName, depth, headed, isActive }]
export function arrangeDepartments(departments) {
  const list = Array.isArray(departments) ? departments : [];
  const active = new Map(list.map((d) => [d.id, d.isActive !== false]));
  return arrange(list).map((d) => ({ ...d, isActive: active.get(d.id) ?? true }));
}
