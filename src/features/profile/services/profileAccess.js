import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { resolveScope, scopeAllows } from "@/lib/auth/scope";
import { AppError, errors } from "@/lib/errors";
import * as profileRepository from "@/features/profile/repositories/profileRepository";

const notFound = () => new AppError("Person not found.", { code: "PERSON_NOT_FOUND", status: 404 });

// The single gate of the employee profile. A person is covered by what the person's CURRENT term says (the active term,
// else the latest): the organization of the term and the department of its open assignment. A user with a scoped right
// sees only people there; a person with no employment is seen only by campus-wide users. Never widen this check.
// Returns { person, term, canEdit }; canEdit = the actor also holds HR.PROFILE.EDIT for this same record.
export async function requireProfileAccess(actor, personId, right, conn = undefined) {
  const scope = await requireScope(actor, right);
  const person = await profileRepository.getPerson(personId, conn);
  if (!person || Number(person.campus_id) !== Number(actor.activeCampusId)) throw notFound();
  const term = await profileRepository.getCurrentTerm(personId, conn);
  const record = term ? { organizationId: term.organization_id, departmentId: term.department_id } : null;
  if (!scope.all && !(record && scopeAllows(scope, record, actor))) throw errors.forbidden();

  let canEdit = right === "HR.PROFILE.EDIT";
  if (!canEdit) {
    const editScope = resolveScope(actor, "HR.PROFILE.EDIT");
    canEdit = editScope.all || Boolean(record && scopeAllows(editScope, record, actor));
  }
  return { person, term, canEdit };
}
