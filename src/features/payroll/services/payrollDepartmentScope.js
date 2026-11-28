import "server-only";
import * as payrollDepartmentRepository from "@/features/payroll/repositories/payrollDepartmentRepository";
import { arrangeDepartments, departmentInScope, needsDepartmentTree } from "@/features/payroll/rules/department-scope";

// Is this department inside what the actor's scope covers? The ONE check the payroll services use for a department record (design-hr-payroll-by-department 4.7),
// instead of scopeAllows (which matches the exact department only, so a Nursing scope would not reach its child ICU while the screen lists it).
//   scope       what requireScope / resolveScope returned for the permission: { all, organizationIds, departmentIds, self }. It already has the plain shape
//               departmentInScope takes ({ all, organizationIds, departmentIds }); `self` covers no department (a payroll run has no owner) and is ignored.
//   department  { id, organizationId }
//   conn        optional: the connection of the transaction the caller is in; omitted = the pool.
// The department tree is read only when the scope has a DEPARTMENT entry and nothing wider already covers the department. It is payroll's own read
// (payrollDepartmentRepository.listScopedDepartments, then arrangeDepartments): the department scopes' subtrees, in SQL, departments of the actor's campus
// ACTIVE OR NOT (final fix wave Ruling 14: a department closed at the end of a month still pays that month, so a scope on it, inactive or not, still covers
// it and everything below it; an organization or campus-wide scope covers its inactive departments as well). An unknown department, a department of another
// campus or one deeper than 8 levels below the scope root is not in the tree and is not covered by a department entry (fail closed).
export async function departmentCovered(actor, scope, department, conn) {
  if (!needsDepartmentTree(scope, department)) return departmentInScope(scope, department, []);
  const reach = { all: false, organizationIds: [], departmentIds: scope.departmentIds, self: false }; // the department entries only: the others were answered above
  const found = await payrollDepartmentRepository.listScopedDepartments(Number(actor.activeCampusId), reach, ...(conn ? [conn] : []));
  return departmentInScope(scope, department, arrangeDepartments(found));
}
