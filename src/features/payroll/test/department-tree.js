// Shared by the payroll service tests that check the department data scope (Task 10, final fix wave Ruling 14). A small department tree and a stand-in for
// payrollDepartmentRepository.listScopedDepartments that answers what the real SQL does: every department of the organizations of the scope, and for each
// department entry of the scope that department and everything below it, ACTIVE OR NOT (payroll's own read does not filter is_active; each row carries isActive).
//
//   Medicity (organization 3)
//     Nursing (30)
//       ICU (32)
//     Housekeeping (31)
//
// CLOSED_TREE adds an INACTIVE department (closed at the end of a month; its people moved on) and an inactive child of it:
//     Nursing (30)
//       Old ward (46, inactive)
//         Old ward annexe (47, inactive)
export const ORG = 3;
export const NURSING = 30;
export const HOUSEKEEPING = 31;
export const ICU = 32;
export const OLD_WARD = 46;
export const OLD_ANNEXE = 47;

const row = (id, name, parentId = null, organizationId = ORG, isActive = true) => ({ id, name, parentId, organizationId, organizationName: "Medicity", depth: 0, isActive });
export const TREE = [row(NURSING, "Nursing"), row(HOUSEKEEPING, "Housekeeping"), row(ICU, "ICU", NURSING)];
export const CLOSED_TREE = [...TREE, row(OLD_WARD, "Old ward", NURSING, ORG, false), row(OLD_ANNEXE, "Old ward annexe", OLD_WARD, ORG, false)];

function below(tree, rootId) {
  const found = new Set([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const d of tree) {
      if (d.parentId !== null && found.has(d.parentId) && !found.has(d.id)) {
        found.add(d.id);
        grew = true;
      }
    }
  }
  return found;
}

// tree -> (campusId, scope) -> the departments the scope reaches in that tree, by name as the repository sorts them. A root that is not in the tree reaches nothing.
export function fakeListScopedDepartmentsOf(tree) {
  return async function listScoped(campusId, scope) {
    const ids = new Set();
    for (const d of tree) if (scope.all || scope.organizationIds.includes(d.organizationId)) ids.add(d.id);
    if (!scope.all) for (const rootId of scope.departmentIds) if (tree.some((d) => d.id === Number(rootId))) for (const id of below(tree, Number(rootId))) ids.add(id);
    return tree.filter((d) => ids.has(d.id)).sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
  };
}

// The tree without inactive departments, as most tests use it.
export const fakeListScopedDepartments = fakeListScopedDepartmentsOf(TREE);
