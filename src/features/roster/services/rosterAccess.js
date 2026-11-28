import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { resolveScope, scopeAllows } from "@/lib/auth/scope";
import { errors } from "@/lib/errors";
import * as rosterRepository from "@/features/roster/repositories/rosterRepository";

// Who may touch a department's duty roster. Rights come ONLY from role assignments with a scope (campus, organization or the
// department itself): departments.head_user_id gives nothing, and a DEPARTMENT scope covers exactly the listed departments, never
// their children (scope.js). One place, so the query and the write service decide the same way.

// The actor's scope for one roster right; throws FORBIDDEN (and audits the denial) when the actor holds it nowhere.
export async function rosterScopeFor(actor, code) {
  if (!actor) throw errors.unauthenticated();
  return requireScope(actor, code);
}

// The department (of the actor's campus) when the actor holds `code` for it, else forbidden. A department of another campus and a
// missing one are the same "not found", so ids cannot be probed.
export async function requireRosterRight(actor, code, departmentId, conn) {
  const scope = await rosterScopeFor(actor, code);
  const department = await rosterRepository.getDepartment(actor.activeCampusId, departmentId, conn);
  if (!department) throw errors.notFound("Department not found.");
  if (!scopeAllows(scope, { organizationId: department.organizationId, departmentId: department.id }, actor)) throw errors.forbidden();
  return department;
}

// Whether the actor holds `code` for the department, without throwing (the grid shows or hides buttons from it).
export function holdsRosterRight(actor, code, department) {
  const scope = resolveScope(actor, code);
  return scopeAllows(scope, { organizationId: department.organizationId, departmentId: department.id }, actor);
}
