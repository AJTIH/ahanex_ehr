import "server-only";
import { z } from "zod";
import { requireScope } from "@/lib/auth/authorization";
import { scopeAllows, scopeSql } from "@/lib/auth/scope";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { campusToday } from "@/features/employee/rules/termRules";
import { completionFieldService } from "@/features/profile/completion/services/completionFieldService";
import * as completionQueryRepository from "@/features/profile/completion/repositories/completionQueryRepository";
import { percentFor } from "@/features/profile/completion/rules/filled";
import * as verificationRepository from "@/features/profile/verification/repositories/verificationRepository";
import { dueDate, isOverdue } from "@/features/profile/verification/rules/due";

const SCOPE_COLUMNS = { organization: "e.organization_id", department: "a.department_id" };
const verifySchema = z.object({ employeeId: z.coerce.number().int().positive(), level: z.coerce.number().int().min(1).max(2) });

// Level n needs its own right: HR staff hold Level 1, the HR Manager Level 2 (assigned on the roles, not fixed here).
const rightFor = (level) => `HR.VERIFY_L${level}.EDIT`;

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "employee_profile_verifications", ...entry }, conn);
}

// One level of one employee: the share of that level's fields filled, whether it is verified, and the due date.
// `tracked` = the employee joined on or after the start date, so a due date applies; earlier staff have none and are never overdue.
function levelView({ facts, counted, labels, verified, joinedOn, days, today, tracked }) {
  const { percent, missing } = percentFor(facts, counted);
  const due = tracked ? dueDate(joinedOn, days) : null;
  return {
    percent,
    missing: missing.map((code) => labels.get(code) ?? code),
    verified: Boolean(verified),
    verifiedAt: verified?.verified_at ?? null,
    verifiedBy: verified?.verified_by_name ?? null,
    due,
    overdue: isOverdue(due, today, Boolean(verified)),
  };
}

export const verificationService = {
  // Every active employee in the viewer's data scope with both levels. Computed on read from the stored profile (never kept, so it
  // cannot drift); the page sorts, searches and pages it in the browser, like "Profiles to complete".
  async list(actor) {
    const scope = await requireScope(actor, "HR.VERIFY.VIEW");
    const [level1Fields, level2Fields, days, facts, verifications] = await Promise.all([
      completionFieldService.countedForCampus(actor.activeCampusId, 1),
      completionFieldService.countedForCampus(actor.activeCampusId, 2),
      completionFieldService.dueDays(),
      completionQueryRepository.listFacts(actor.activeCampusId, scopeSql(scope, SCOPE_COLUMNS, actor)),
      verificationRepository.listByCampus(actor.activeCampusId),
    ]);
    const labels = new Map([...level1Fields, ...level2Fields].map((field) => [field.fieldCode, field.label]));
    const done = new Map(verifications.map((v) => [`${v.employee_id}:${v.level_no}`, v]));
    const today = campusToday();
    const rows = facts.map((row) => {
      const tracked = !days.fromDate || (row.joined_on !== null && row.joined_on >= days.fromDate);
      const key = (level) => done.get(`${row.employee_id}:${level}`);
      const level1 = levelView({ facts: row, counted: level1Fields, labels, verified: key(1), joinedOn: row.joined_on, days: days.level1, today, tracked });
      const level2 = levelView({ facts: row, counted: level2Fields, labels, verified: key(2), joinedOn: row.joined_on, days: days.level2, today, tracked });
      return {
        employeeId: Number(row.employee_id),
        personId: Number(row.person_id),
        employeeNo: row.employee_no,
        name: row.full_name,
        joinedOn: row.joined_on,
        enteredBy: row.entered_by,
        level1,
        level2: { ...level2, waitingForLevel1: !level1.verified },
      };
    });
    return { rows, days };
  },

  // Where one employee stands, for the "Profile verification pending" chip of the profile: { level: 1 | 2 } when a level is still to be verified
  // (Level 1 first, then Level 2), or null when both are done or the term is not the current one. `term` is the person's current term as the profile
  // loaded it (employee_id, status, organization_id, department_id): the profile page already checked the viewer may see this person, and this
  // checks the viewer's own verification View right in that employee's scope.
  async pendingFor(actor, term) {
    const scope = await requireScope(actor, "HR.VERIFY.VIEW");
    if (!scopeAllows(scope, { organizationId: term.organization_id, departmentId: term.department_id }, actor)) throw errors.forbidden();
    if (term.status !== "ACTIVE") return null;
    const verified = new Set((await verificationRepository.listForEmployee(term.employee_id)).map((row) => Number(row.level_no)));
    if (!verified.has(1)) return { level: 1 };
    if (!verified.has(2)) return { level: 2 };
    return null;
  },

  // Verifies one level of one employee. The profile is re-read here, inside the viewer's scope, so a stale page or a hand-made request can
  // never verify an incomplete profile or one outside the scope; Level 2 needs Level 1 first; one row per level, never changed afterwards.
  async verify(actor, input) {
    const { employeeId, level } = verifySchema.parse(input);
    const scope = await requireScope(actor, rightFor(level));
    const counted = await completionFieldService.countedForCampus(actor.activeCampusId, level);
    return withTransaction(async (conn) => {
      const [facts] = await completionQueryRepository.listFacts(actor.activeCampusId, scopeSql(scope, SCOPE_COLUMNS, actor), conn, { employeeId });
      if (!facts) throw errors.notFound("Employee not found.");
      const existing = (await verificationRepository.listForEmployee(employeeId, conn)).map((row) => Number(row.level_no));
      if (existing.includes(level)) throw errors.conflict(`Level ${level} is already verified.`);
      if (level === 2 && !existing.includes(1)) throw errors.validation("Verify Level 1 before Level 2.");
      const { percent } = percentFor(facts, counted);
      if (percent < 100) throw errors.validation(`Profile not complete (${percent}%). Please complete it before verifying Level ${level}.`);
      try {
        const id = await verificationRepository.insert({ campusId: actor.activeCampusId, employeeId, level, percent, verifiedBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "CREATE", entityId: id, summary: `Profile of employee ${facts.employee_no} verified at Level ${level}`, newValues: { employeeId, level, percent } });
        return { id, level };
      } catch (error) {
        if (isDuplicateEntryError(error)) throw errors.conflict(`Level ${level} is already verified.`);
        throw error;
      }
    });
  },
};
