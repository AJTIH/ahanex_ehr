import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { scopeAllows } from "@/lib/auth/scope";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as employeeRepository from "@/features/employee/repositories/employeeRepository";
import * as employmentRepository from "@/features/employee/repositories/employmentRepository";
import * as probationRepository from "@/features/employee/repositories/probationRepository";
import { hrPolicyService } from "@/features/hr-policy/services/hrPolicyService";
import { addDays, campusToday, canExtendProbation, probationSchedule } from "@/features/employee/rules/termRules";
import { confirmSchema, extendSchema, reviewSchema } from "@/features/employee/validations/probation-validation";

const notFound = () => new AppError("Employee not found.", { code: "EMPLOYEE_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "employee_probations", ...entry }, conn);
}

// The term the user may act on: right (View or Edit), campus, scope of the term's organization and department.
async function loadTerm(actor, employeeId, right) {
  const scope = await requireScope(actor, right);
  const employee = await employeeRepository.getEmployee(employeeId);
  if (!employee || Number(employee.campus_id) !== Number(actor.activeCampusId)) throw notFound();
  if (!scopeAllows(scope, { organizationId: employee.organization_id, departmentId: employee.department_id }, actor)) throw errors.forbidden();
  return employee;
}

// What the screen shows: the stored row plus the dates the policy derives from it.
function describe(row, today) {
  const schedule = probationSchedule(row.started_on, row.base_days);
  const endsOn = addDays(row.started_on, Number(row.base_days) + Number(row.extension_days) - 1);
  const status = row.confirmed_on ? "CONFIRMED" : today > endsOn ? "OVERDUE" : "IN_PROGRESS";
  return {
    startedOn: row.started_on,
    baseDays: Number(row.base_days),
    extensionDays: Number(row.extension_days),
    extensionReason: row.extension_reason ?? null,
    extensionNote: row.extension_note ?? null,
    endsOn,
    midReview: { from: schedule.midReviewFrom, to: schedule.midReviewTo, doneOn: row.mid_review_done_on },
    finalReview: { from: schedule.finalReviewFrom, to: schedule.finalReviewTo, doneOn: row.final_review_done_on },
    confirmedOn: row.confirmed_on,
    autoConfirmed: Boolean(Number(row.auto_confirmed ?? 0)),
    status,
  };
}

// Inside a transaction: the locked probation row of an ACTIVE, not yet confirmed term.
async function openProbation(employee, conn) {
  if (employee.status !== "ACTIVE") throw errors.validation("Only the current term of an employee has a probation to change.");
  const row = await probationRepository.getProbation(employee.id, { forUpdate: true }, conn);
  if (!row) throw errors.validation("This term has no probation.");
  if (row.confirmed_on) throw errors.validation(`The employee was confirmed on ${row.confirmed_on}; the probation can no longer change.`);
  return row;
}

export const probationService = {
  // The probation of the employee's current term, or null when the term has none (for example a move from contract to permanent).
  async get(actor, employeeId) {
    const employee = await loadTerm(actor, employeeId, "HR.PROBATION.VIEW");
    const row = await probationRepository.getProbation(employee.id);
    return row ? describe(row, campusToday()) : null;
  },

  // What a "send for approval" request carries (and the approver sees): the dates of the open probation, so it is read once, when sending.
  // Needs the probation Edit right in the employee's scope. A probation already confirmed, or none, cannot be sent.
  async snapshotForRequest(actor, employeeId) {
    const employee = await loadTerm(actor, employeeId, "HR.PROBATION.EDIT");
    if (employee.status !== "ACTIVE") throw errors.validation("Only the current term of an employee has a probation to confirm.");
    const row = await probationRepository.getProbation(employee.id);
    if (!row) throw errors.validation("This term has no probation.");
    if (row.confirmed_on) throw errors.validation(`The employee was confirmed on ${row.confirmed_on}.`);
    const view = describe(row, campusToday());
    return { startedOn: view.startedOn, endsOn: view.endsOn, extensionDays: view.extensionDays };
  },

  // The probation of the employee a PROBATION_CONFIRMATION request is about, for the approver's screen. `request` is approvalService.get()'s
  // result, which already limited it to people who may see the request; no probation right is needed to read it from here.
  async forApprover(request) {
    if (request.documentType !== "PROBATION_CONFIRMATION") return null;
    const row = await probationRepository.getProbation(request.subjectId);
    return row ? describe(row, campusToday()) : null;
  },

  // The approver extends the probation instead of confirming (the confirmation request is then closed by the same transaction, see
  // probation-actions). No rights check: the caller proved the person is an assigned approver of an open request for this employee. Same limits
  // as a manual extension (policy: at most 60 days in all, 240 days of probation).
  async extendByApprover(conn, actor, { employeeId, days, reasonCode, note }) {
    const term = await employmentRepository.getTermForUpdate(employeeId, conn);
    if (!term || Number(term.campus_id) !== Number(actor.activeCampusId)) throw notFound();
    if (term.status !== "ACTIVE") throw errors.validation("The term was closed, so the probation cannot be extended.");
    const row = await probationRepository.getProbation(employeeId, { forUpdate: true }, conn);
    if (!row) throw errors.validation("This term has no probation.");
    if (row.confirmed_on) throw errors.validation(`The employee was confirmed on ${row.confirmed_on}; the probation can no longer change.`);
    const policy = await hrPolicyService.getPolicy();
    const verdict = canExtendProbation({ extensionDays: Number(row.extension_days), addDays: days, baseDays: Number(row.base_days), maxExtension: policy.probationExtensionMaxDays, maxTotal: policy.probationTotalMaxDays });
    if (!verdict.ok) throw errors.validation(verdict.reason);
    await probationRepository.addExtension(employeeId, days, reasonCode, note ?? null, actor.id, conn);
    await audit(actor, conn, {
      eventType: "UPDATE",
      entityId: Number(employeeId),
      summary: `Employee ${term.employee_no}: probation extended by ${days} days by the approver`,
      oldValues: { extensionDays: Number(row.extension_days) },
      newValues: { extensionDays: Number(row.extension_days) + days, reasonCode },
    });
  },

  async recordReview(actor, employeeId, input) {
    const data = reviewSchema.parse(input);
    const employee = await loadTerm(actor, employeeId, "HR.PROBATION.EDIT");
    await withTransaction(async (conn) => {
      const row = await openProbation(employee, conn);
      if (data.doneOn < row.started_on) throw errors.validation(`The review cannot be before the probation started on ${row.started_on}.`);
      await probationRepository.setReview(employee.id, data.kind, data.doneOn, actor.id, conn);
      await audit(actor, conn, { eventType: "UPDATE", entityId: Number(employee.id), summary: `Employee ${employee.employee_no}: ${data.kind === "MID" ? "mid" : "final"} probation review recorded`, newValues: data });
    });
  },

  // Extends by `days`, never beyond the policy (extension at most 60 days in all, whole probation at most 240).
  async extend(actor, employeeId, input) {
    const data = extendSchema.parse(input);
    const employee = await loadTerm(actor, employeeId, "HR.PROBATION.EDIT");
    const policy = await hrPolicyService.getPolicy();
    await withTransaction(async (conn) => {
      const row = await openProbation(employee, conn);
      const verdict = canExtendProbation({ extensionDays: Number(row.extension_days), addDays: data.days, baseDays: Number(row.base_days), maxExtension: policy.probationExtensionMaxDays, maxTotal: policy.probationTotalMaxDays });
      if (!verdict.ok) throw errors.validation(verdict.reason);
      await probationRepository.addExtension(employee.id, data.days, data.reasonCode, data.note, actor.id, conn);
      await audit(actor, conn, {
        eventType: "UPDATE",
        entityId: Number(employee.id),
        summary: `Employee ${employee.employee_no}: probation extended by ${data.days} days`,
        oldValues: { extensionDays: Number(row.extension_days) },
        newValues: { extensionDays: Number(row.extension_days) + data.days, reasonCode: data.reasonCode }, // the typed note is not written to the audit trail
      });
    });
  },

  async confirm(actor, employeeId, input) {
    const data = confirmSchema.parse(input);
    const employee = await loadTerm(actor, employeeId, "HR.PROBATION.EDIT");
    await withTransaction(async (conn) => {
      const row = await openProbation(employee, conn);
      if (data.confirmedOn < row.started_on) throw errors.validation(`The confirmation cannot be before the probation started on ${row.started_on}.`);
      await probationRepository.setConfirmed(employee.id, data.confirmedOn, actor.id, conn);
      await audit(actor, conn, { eventType: "UPDATE", entityId: Number(employee.id), summary: `Employee ${employee.employee_no} confirmed`, newValues: { confirmedOn: data.confirmedOn } });
    });
  },

  // The action of an APPROVED probation-confirmation request (approval workflow, executionService): the approvers have decided, so there is
  // no permission check here (the caller is the execution service). Same writes and audit as confirm(). Safe to run again: a probation that is
  // already confirmed on that date, or whose term has moved on, changes nothing and returns false.
  async confirmApproved(conn, actor, { employeeId, confirmedOn }) {
    const data = confirmSchema.parse({ confirmedOn });
    const term = await employmentRepository.getTermForUpdate(employeeId, conn);
    if (!term || Number(term.campus_id) !== Number(actor.activeCampusId)) throw notFound();
    if (term.status !== "ACTIVE") throw errors.validation("The term was closed after the request was approved, so the confirmation cannot be recorded.");
    const row = await probationRepository.getProbation(employeeId, { forUpdate: true }, conn);
    if (!row) throw errors.validation("This term has no probation.");
    if (row.confirmed_on) return false; // already confirmed (a retry, or someone confirmed it by hand)
    if (data.confirmedOn < row.started_on) throw errors.validation(`The confirmation cannot be before the probation started on ${row.started_on}.`);
    await probationRepository.setConfirmed(employeeId, data.confirmedOn, actor.id, conn);
    await audit(actor, conn, { eventType: "UPDATE", entityId: Number(employeeId), summary: `Employee ${term.employee_no} confirmed after approval`, newValues: { confirmedOn: data.confirmedOn } });
    return true;
  },

  // Worker only (no permission check, like employmentService): confirms a probation nobody finished, `confirmedOn` being its end date.
  // Lock order is the manual path's: the term first, then the probation row. Returns false and writes nothing when there is nothing
  // to do (term gone or not ACTIVE, already confirmed, a final review exists, or an extension moved the end date past `confirmedOn`).
  async autoConfirm(conn, actor, { employeeId, confirmedOn }) {
    const term = await employmentRepository.getTermForUpdate(employeeId, conn);
    if (!term || Number(term.campus_id) !== Number(actor.activeCampusId) || term.status !== "ACTIVE") return false;
    const row = await probationRepository.getProbation(employeeId, { forUpdate: true }, conn);
    if (!row || row.confirmed_on || row.final_review_done_on) return false;
    if (addDays(row.started_on, Number(row.base_days) + Number(row.extension_days) - 1) > confirmedOn) return false;
    if (!(await probationRepository.setAutoConfirmed(employeeId, confirmedOn, conn))) return false;
    await audit(actor, conn, { eventType: "UPDATE", entityId: Number(employeeId), summary: `Employee ${term.employee_no} auto-confirmed after probation`, newValues: { confirmedOn, autoConfirmed: true } });
    return true;
  },
};
