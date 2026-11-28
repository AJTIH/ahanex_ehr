import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { scopeAllows, scopeSql } from "@/lib/auth/scope";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as employeeRepository from "@/features/employee/repositories/employeeRepository";
import * as scheduledTermRepository from "@/features/employee/repositories/scheduledTermRepository";
import { employmentService } from "@/features/employee/services/employmentService";
import { hrPolicyService } from "@/features/hr-policy/services/hrPolicyService";
import { campusToday } from "@/features/employee/rules/termRules";
import { issueTermSchema } from "@/features/employee/validations/employee-validation";

// The one owner of employee_scheduled_terms for people: HR approves a renewal / conversion ahead of time, or cancels it. The daily
// worker executes the rows (a later task). Rule: no free text and no sensitive value in an audit event.

const notFound = () => new AppError("Employee not found.", { code: "EMPLOYEE_NOT_FOUND", status: 404 });
const MAX_TERMS = 500;
const SCOPE_COLUMNS = { organization: "e.organization_id", department: "a.department_id" };

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "employee_scheduled_terms", ...entry }, conn);
}

const recordOf = (employee) => ({ organizationId: employee.organization_id, departmentId: employee.department_id });

export const scheduledTermService = {
  // "Approve now, run on the start day". Same rules as issuing the term by hand, but the start must be after today.
  async schedule(actor, employeeId, input) {
    const data = issueTermSchema.parse(input);
    const scope = await requireScope(actor, "HR.RENEWAL.EDIT");
    const employee = await employeeRepository.getEmployee(employeeId);
    if (!employee || Number(employee.campus_id) !== Number(actor.activeCampusId)) throw notFound();
    if (!scopeAllows(scope, recordOf(employee), actor)) throw errors.forbidden();
    const policy = await hrPolicyService.getPolicy();
    if (!policy.autoRenewEnabled) throw errors.validation("Automatic renewal is switched off in the policy settings.");
    if (data.termStart <= campusToday()) throw errors.validation("Choose a start date after today. A start today or earlier is approved and issued now.");

    return withTransaction(async (conn) => {
      const { current } = await employmentService.assertNextTermAllowed(conn, actor, { employeeId, action: data.action, categoryId: data.categoryId, termStart: data.termStart });
      let id;
      try {
        id = await scheduledTermRepository.insert({ campusId: actor.activeCampusId, employeeId, action: data.action, categoryId: data.categoryId, termStart: data.termStart, approvedBy: actor.id }, conn);
      } catch (error) {
        if (isDuplicateEntryError(error)) throw errors.conflict("A renewal is already scheduled for this term.");
        throw error;
      }
      await audit(actor, conn, {
        eventType: "SCHEDULED_TERM_CREATED",
        entityId: id,
        summary: `Renewal of Emp No ${current.employee_no} scheduled`,
        newValues: { employeeId: Number(employeeId), action: data.action, categoryId: data.categoryId, termStart: data.termStart },
      });
      return { id };
    });
  },

  // HR withdraws an approval that has not run yet.
  async cancel(actor, id) {
    const scope = await requireScope(actor, "HR.RENEWAL.EDIT");
    return withTransaction(async (conn) => {
      const row = await scheduledTermRepository.getForUpdate(id, conn);
      if (!row || Number(row.campus_id) !== Number(actor.activeCampusId)) throw errors.notFound("Scheduled renewal not found.");
      const employee = await employeeRepository.getEmployee(row.employee_id, conn);
      if (!employee || !scopeAllows(scope, recordOf(employee), actor)) throw errors.forbidden();
      if (row.status !== "PENDING") throw errors.conflict("This renewal is no longer scheduled. Refresh and check.");
      const done = await scheduledTermRepository.markCancelled(Number(id), { reason: "Cancelled by HR", cancelledBy: actor.id }, conn);
      if (!done) throw errors.conflict("This renewal is no longer scheduled. Refresh and check.");
      await audit(actor, conn, {
        eventType: "SCHEDULED_TERM_CANCELLED",
        entityId: Number(id),
        summary: "Scheduled renewal cancelled",
        newValues: { employeeId: Number(row.employee_id), status: "CANCELLED" },
      });
      return { ok: true };
    });
  },

  // Worker only (no permission check, like employmentService): the System actor { id: null, activeCampusId } records what happened to a
  // PENDING row. Each mark is status-guarded; the audit row is written only when the mark changed the row, in the caller's transaction.
  // Audit text is fixed: no free text, no error message.
  async markDoneBySystem(conn, actor, row, resultEmployeeId) {
    if (!(await scheduledTermRepository.markDone(row.id, resultEmployeeId, conn))) return false;
    await audit(actor, conn, { eventType: "SCHEDULED_TERM_DONE", entityId: Number(row.id), summary: "Scheduled renewal carried out by the system", newValues: { employeeId: Number(row.employee_id), status: "DONE" } });
    return true;
  },

  async markCancelledBySystem(conn, actor, row, reason) {
    if (!(await scheduledTermRepository.markCancelled(row.id, { reason }, conn))) return false;
    await audit(actor, conn, { eventType: "SCHEDULED_TERM_CANCELLED", entityId: Number(row.id), summary: "Scheduled renewal cancelled by the system", newValues: { employeeId: Number(row.employee_id), status: "CANCELLED" } });
    return true;
  },

  async markFailedBySystem(conn, actor, row, reason) {
    if (!(await scheduledTermRepository.markFailed(row.id, reason, conn))) return false;
    await audit(actor, conn, { eventType: "SCHEDULED_TERM_FAILED", entityId: Number(row.id), summary: "Scheduled renewal failed", newValues: { employeeId: Number(row.employee_id), status: "FAILED" } });
    return true;
  },

  // For the Renewals page: the newest PENDING or FAILED row of each listed term, limited in SQL to the user's data scope.
  async listForTerms(actor, employeeIds) {
    const scope = await requireScope(actor, "HR.RENEWAL.VIEW");
    const ids = [...new Set((employeeIds ?? []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, MAX_TERMS);
    const rows = await scheduledTermRepository.latestForTerms(actor.activeCampusId, ids, scopeSql(scope, SCOPE_COLUMNS, actor));
    const map = new Map();
    for (const row of rows) {
      const key = Number(row.employee_id);
      if (map.has(key)) continue; // rows arrive newest first
      map.set(key, { id: Number(row.id), action: row.action, termStart: row.term_start, status: row.status, reason: row.reason ?? null, approvedByName: row.approved_by_name });
    }
    return map;
  },
};
