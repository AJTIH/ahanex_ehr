import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { scopeAllows } from "@/lib/auth/scope";
import { withTransaction } from "@/lib/db/transaction";
import { errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { sequenceService } from "@/services/sequenceService";
import * as employmentRepository from "@/features/employee/repositories/employmentRepository";
import { hrPolicyService } from "@/features/hr-policy/services/hrPolicyService";
import { notificationService } from "@/features/notification/services/notificationService";
import { approvalService } from "@/features/approval/services/approvalService";
import { workflowService } from "@/features/approval/services/workflowService";
import * as creditRepository from "@/features/leave-balance/repositories/leaveCreditRepository";
import { leaveLedgerService } from "@/features/leave-balance/services/leaveLedgerService";
import { assertRangeOpenForEmployment } from "@/features/payroll/services/payrollLockGuard";
import { FLAG_LABELS, LEAVE_DIRECTOR_KIND, LEAVE_FLAGS, LEAVE_KIND } from "@/features/leave-application/constants/leave-application-constants";
import { buildLeaveContext, campusToday } from "@/features/leave-application/lib/build-leave-context";
import * as repo from "@/features/leave-application/repositories/leaveApplicationRepository";
import { planLeave } from "@/features/leave-application/rules/leave-checks";
import { CANCEL_REASON_MIN, applicationIdSchema, applyLeaveSchema, cancelLeaveSchema } from "@/features/leave-application/validations/leave-application-validation";

// Leave applications (tables leave_applications, leave_application_days): preview and send an application, the result of its approval (the ledger debit is
// the approved action), withdraw and cancel. The rules are in rules/leave-checks.js; the ledger is written only through leaveLedgerService; the approval is
// the engine's (kinds LEAVE and LEAVE_DIRECTOR, started with approvalService.start inside the same transaction as the application).
//
// Authorization: an employee applies for their OWN employment (found from the signed-in login's person, never from the request) with no data right; HR
// applies on behalf of someone with HR.LEAVE.APPLY in the employee's scope. Cancelling an approved leave: the employee before its first day, HR.LEAVE.CANCEL
// (campus-wide) any time. The person's gender / doctor flag are read inside the context builder only and are never returned, audited or logged.

const fmt = (tenths) => (tenths / 10).toFixed(1);
const dmy = (iso) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
export const REMINDER_KIND = "LEAVE_REMINDER";

// LV-<year the number was issued in>-<6 digits>. The year is stored with the number (the number restarts every year).
export const applicationLabel = (applicationNo, applicationYear) => `LV-${applicationYear}-${String(applicationNo).padStart(6, "0")}`;

async function audit(actor, conn, ip, entry) {
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "leave_applications", ...entry }, conn);
}

// "SELF" when the employment is the signed-in person's own; "ON_BEHALF" when HR.LEAVE.APPLY covers the employee; else forbidden.
async function authorizeApply(actor, ctx) {
  if (actor.personId != null && Number(actor.personId) === Number(ctx.personId)) return "SELF";
  const scope = await requireScope(actor, "HR.LEAVE.APPLY");
  if (!scopeAllows(scope, { organizationId: ctx.organizationId, departmentId: ctx.departmentId }, actor)) throw errors.forbidden();
  return "ON_BEHALF";
}

// The employment an application is for: the one named (HR on behalf) or the signed-in person's latest employment.
async function resolveEmploymentId(actor, input) {
  if (input.employmentId != null) return Number(input.employmentId);
  if (actor.personId == null) throw errors.validation("Your login is not linked to an employee. Ask HR.");
  const latest = await employmentRepository.findLatestEmployment(actor.personId);
  if (!latest) throw errors.validation("You have no employment record. Ask HR.");
  return Number(latest.id);
}

// The planLeave result plus the facts the application needs, with the checks that belong to the service rather than the rules.
async function plan(actor, input, conn) {
  const employmentId = await resolveEmploymentId(actor, input);
  const built = await buildLeaveContext({ campusId: actor.activeCampusId, employmentId, leaveTypeId: input.leaveTypeId, from: input.from, to: input.to, session: input.session }, conn);
  const mode = await authorizeApply(actor, built.ctx);
  const result = planLeave(built.planInput);
  const errorsList = [...result.errors];
  if (!built.inService) errorsList.unshift({ code: "NOT_IN_SERVICE", message: "The employee is not in service on all of these dates." });
  if (input.from < built.today && !input.sanctionNote) errorsList.push({ code: "SANCTION_NOTE", message: "Say who sanctioned this leave by phone, and when." });
  return { ...built, mode, result, errors: errorsList, kind: result.needsDirector ? LEAVE_DIRECTOR_KIND : LEAVE_KIND };
}

const flagWarnings = (result, built) => {
  const warnings = [];
  const has = (flag) => result.flags.includes(flag);
  if (has(LEAVE_FLAGS.DIRECTOR_TYPE)) warnings.push("This kind of leave always needs the Director's approval.");
  if (has(LEAVE_FLAGS.OVER_DIRECTOR_DAYS)) warnings.push("This is a long leave: the Director will also approve it.");
  if (has(LEAVE_FLAGS.LATE)) warnings.push("This application is late: the Director will also approve it.");
  if (has(LEAVE_FLAGS.PROVISIONAL)) warnings.push("This leave starts before today: it is a provisional leave and HR will check it.");
  if (has(LEAVE_FLAGS.OVER_WINDOW)) warnings.push(`This is more than ${built.planInput.settings.windowMax} days of leave within ${built.planInput.settings.windowDays} days: HR will decide.`);
  if (has(LEAVE_FLAGS.ROSTER_MISSING)) warnings.push(`No duty roster is published for ${result.days.filter((d) => d.unrostered).length} of these days; the approvers will confirm them.`);
  if (has(LEAVE_FLAGS.CERTIFICATE_REQUIRED)) warnings.push("This is a second sick leave within 30 days. Give the medical certificate to HR.");
  return warnings;
};

// The stage names of the workflow this application would go through, or null when no workflow has been created for the kind.
async function stepsFor(kind, built, conn) {
  const match = await workflowService.findFor(kind, { campusId: built.ctx.campusId, organizationId: built.ctx.organizationId, departmentId: built.ctx.departmentId, employmentCategoryId: built.ctx.categoryId }, conn);
  if (!match) return null;
  const version = await workflowService.loadVersionById(match.versionId, conn);
  return version.stages.map((s) => ({ stageNo: s.stageNo, name: s.name, skippable: Boolean(s.skipIfNoApprover) }));
}

export const leaveApplicationService = {
  // What would happen if this application were sent: the days, the conversion, the balances after, the flags and the approval steps. Writes nothing.
  async preview(actor, input) {
    const data = applyLeaveSchema.parse(input);
    const built = await plan(actor, data, undefined);
    const { result } = built;
    const steps = await stepsFor(built.kind, built, undefined);
    const messages = built.errors.map((e) => e.message);
    if (steps === null) messages.push("No approval workflow has been created for leave yet. Ask HR.");
    const available = (typeId) => (built.planInput.existing.balanceByType.get(typeId) ?? 0) - (built.planInput.existing.pendingByType.get(typeId) ?? 0);
    const balanceAfter = [...result.perType].map(([typeId, tenths]) => ({ code: built.names.get(typeId)?.code ?? String(typeId), before: fmt(available(typeId)), after: fmt(available(typeId) - tenths) }));
    return {
      employee: { empNo: built.ctx.empNo, fullName: built.ctx.fullName },
      days: result.days.map((d) => ({ date: d.date, kind: d.kind, days: fmt(d.tenths), leaveTypeCode: d.leaveTypeId == null ? null : (built.names.get(d.leaveTypeId)?.code ?? null), holidayName: d.holidayName, unrostered: d.unrostered })),
      leaveDays: fmt(result.leaveDays),
      perType: [...result.perType].map(([typeId, tenths]) => ({ leaveTypeId: typeId, code: built.names.get(typeId)?.code ?? String(typeId), days: fmt(tenths) })),
      conversion: result.conversion && { from: built.names.get(result.conversion.fromTypeId)?.code, to: built.names.get(result.conversion.toTypeId)?.code, days: fmt(result.conversion.tenths) },
      balanceAfter,
      flags: result.flags.map((flag) => ({ code: flag, label: FLAG_LABELS[flag] })),
      needsDirector: result.needsDirector,
      kind: built.kind,
      steps: steps ?? [],
      errors: messages,
      warnings: flagWarnings(result, built),
    };
  },

  // Sends an application: ONE transaction that locks the employment, checks everything again, writes the application and its days, starts the approval and
  // audits. Returns { applicationId, applicationNo } (the number is the display text, LV-<year>-<6 digits>).
  async submit(actor, input) {
    const data = applyLeaveSchema.parse(input);
    const employmentId = await resolveEmploymentId(actor, data);
    try {
      return await withTransaction(async (conn) => {
        await creditRepository.lockEmployment(employmentId, conn); // the single serialisation point: two submits of one person queue here
        const built = await plan(actor, { ...data, employmentId }, conn);
        if (built.errors.length > 0) throw errors.validation(built.errors[0].message, { form: built.errors.map((e) => e.message) });
        const { ctx, result, kind } = built;
        await assertRangeOpenForEmployment(conn, ctx.employmentId, data.from, data.to); // every payroll month the leave days touch must be open
        const year = Number(built.today.slice(0, 4));
        const number = await sequenceService.nextNumber(conn, { campusId: ctx.campusId, documentType: "LEAVE", year });
        const flags = result.flags;
        const applicationId = await repo.insertApplication(
          {
            campusId: ctx.campusId,
            applicationNo: number,
            applicationYear: year,
            employmentId: ctx.employmentId,
            employeeId: ctx.employeeId,
            organizationId: ctx.organizationId,
            departmentId: ctx.departmentId,
            leaveTypeId: built.planInput.type.id,
            fromDate: data.from,
            toDate: data.to,
            session: data.from === data.to ? data.session : "FULL",
            leaveTenths: result.leaveDays,
            reason: data.reason,
            sanctionNote: data.sanctionNote ?? null,
            needsDirector: result.needsDirector,
            flags,
            appliedBy: actor.id,
          },
          conn,
        );
        await repo.insertDays(
          applicationId,
          ctx.employmentId,
          result.days.map((d) => ({ date: d.date, dayKind: d.kind, leaveTypeId: d.leaveTypeId, tenths: d.tenths, holidayId: d.holidayId, rosterShiftId: null, unrostered: d.unrostered, countsForWeeklyOff: Number(built.typeRow.counts_for_weekly_off) === 1 })),
          conn,
        );
        const label = applicationLabel(number, year);
        const started = await approvalService.start(conn, actor, {
          documentType: kind,
          subjectId: applicationId,
          payload: { applicationNo: label, leaveType: built.planInput.type.code, from: data.from, to: data.to, leaveDays: fmt(result.leaveDays), flags: flags.join(",") },
        });
        await repo.setApprovalRequest(applicationId, started.requestId, conn);
        const { ip } = await getRequestContext();
        await audit(actor, conn, ip, {
          entityId: applicationId,
          eventType: "LEAVE_APPLIED",
          summary: `Leave application ${label} sent`,
          newValues: { employmentId: ctx.employmentId, leaveTypeId: built.planInput.type.id, from: data.from, to: data.to, leaveDays: fmt(result.leaveDays), flags, kind, onBehalf: built.mode === "ON_BEHALF" },
        });
        return { applicationId, applicationNo: label };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("You already have leave applied for on some of these days.");
      throw error;
    }
  },

  // The approved action (the kind's execution handler, its own transaction): debits the ledger for the application's leave days, then marks it APPROVED.
  // Running it twice debits once. If the balance no longer covers the leave the action fails and the application stays PENDING.
  async applyApproved(conn, actor, request) {
    const app = await repo.getApplicationForUpdate(Number(request.subject_id), conn);
    if (!app) throw errors.notFound("The leave application was not found.");
    if (app.status === "APPROVED") return;
    if (app.status !== "PENDING") throw errors.conflict("This application is no longer waiting for approval.");
    await assertRangeOpenForEmployment(conn, app.employmentId, app.fromDate, app.toDate);
    const perType = await repo.sumDaysByTypeOfApplication(app.id, conn);
    const label = applicationLabel(app.applicationNo, app.applicationYear);
    await leaveLedgerService.postDebits(conn, actor, {
      employmentId: app.employmentId,
      applicationId: app.id,
      applicationLabel: label,
      entries: perType.map((p) => ({ leaveTypeId: p.leaveTypeId, tenths: p.tenths, effectiveOn: p.firstDate })),
    });
    await repo.setStatus(app.id, "APPROVED", { decided: true }, conn);
    const { ip } = await getRequestContext();
    await audit(actor, conn, ip, { entityId: app.id, eventType: "LEAVE_APPROVED", summary: `Leave application ${label} approved`, newValues: { leaveDays: fmt(app.leaveDays) } });
  },

  // The request ended without approval (rejected, returned, or withdrawn): the application follows and its days are free again. Idempotent.
  async onRequestClosed(conn, actor, request, outcome) {
    const app = await repo.getApplicationForUpdate(Number(request.subject_id), conn);
    if (!app || app.status !== "PENDING") return;
    const status = { REJECTED: "REJECTED", RETURNED: "RETURNED", CANCELLED: "WITHDRAWN" }[outcome];
    if (!status) throw new Error(`Unknown outcome ${outcome}`);
    await assertRangeOpenForEmployment(conn, app.employmentId, app.fromDate, app.toDate); // freeing the days changes how they read
    await repo.deactivateDays(app.id, conn);
    await repo.setStatus(app.id, status, { decided: status !== "WITHDRAWN" }, conn);
    const { ip } = await getRequestContext();
    await audit(actor, conn, ip, { entityId: app.id, eventType: `LEAVE_${status}`, summary: `Leave application ${applicationLabel(app.applicationNo, app.applicationYear)} ${status.toLowerCase()}` });
  },

  // HR (or whoever holds HR.LEAVE.VIEW over the application) reminds the people its current step is waiting for: ONE notification each (the bell, and an e-mail copy
  // after the commit), at most once per application per India day, and only from the day after the step's due day (the same rule the Applications list calls
  // Overdue). Nothing is sent for an application that is not waiting, or whose step has nobody assigned (HELD: there is nobody to remind; an administrator must set
  // an approver in Approvals). The message carries the application number, Emp No and the dates only: no
  // reason, no leave type. Returns { reminded: number of people notified }.
  async remind(actor, applicationId) {
    const id = applicationIdSchema.parse(applicationId);
    const { hodApprovalDays } = await hrPolicyService.getPolicy();
    return withTransaction(async (conn) => {
      const app = await repo.getApplicationForUpdate(id, conn);
      if (!app || app.campusId !== Number(actor.activeCampusId)) throw errors.notFound("The leave application was not found.");
      const scope = await requireScope(actor, "HR.LEAVE.VIEW").catch(() => null);
      if (!scope || !scopeAllows(scope, { organizationId: app.organizationId, departmentId: app.departmentId }, actor)) throw errors.notFound("The leave application was not found.");
      const step = app.status === "PENDING" && app.requestStatus === "PENDING" ? await repo.getWaitingStep(app.id, hodApprovalDays, conn) : null;
      if (!step) throw errors.conflict("Nothing is waiting on this application.");
      if (step.approverUserIds.length === 0) throw errors.conflict("Nobody is assigned to this step, so there is nobody to remind. Ask an administrator to set an approver in Approvals.");
      const today = campusToday();
      if (!step.dueOn || today <= step.dueOn) throw errors.conflict("This application is not overdue yet. A reminder can be sent from the day after its due date.");
      const since = new Date(Date.parse(`${today}T00:00:00+05:30`)); // the start of today, India time
      const source = { module: "leave_application", id: app.id };
      if (await notificationService.existsSince(conn, { campusId: app.campusId, kind: REMINDER_KIND, source, since })) throw errors.conflict("Already reminded today.");
      const ctx = await repo.getEmploymentContext(app.employmentId, app.fromDate, conn);
      const label = applicationLabel(app.applicationNo, app.applicationYear);
      const dates = app.fromDate === app.toDate ? dmy(app.fromDate) : `${dmy(app.fromDate)} to ${dmy(app.toDate)}`;
      const reminded = await notificationService.notifyMany(conn, step.approverUserIds, {
        campusId: app.campusId,
        kind: REMINDER_KIND,
        title: `Leave application ${label} is waiting for you`,
        body: `Emp No ${ctx?.empNo ?? ""}, ${dates}. It has been waiting at "${step.stageName}"${step.openedOn ? ` since ${dmy(step.openedOn)}` : ""}.`,
        href: `/approvals/${step.requestId}`,
        source,
        email: true,
      });
      const { ip } = await getRequestContext();
      await audit(actor, conn, ip, { entityId: app.id, eventType: "LEAVE_REMINDED", summary: `Reminder sent for leave application ${label}`, newValues: { stageNo: step.stageNo, reminded } });
      return { reminded };
    });
  },

  // The applicant withdraws an application that is still waiting. The engine ends the request and tells the close handler, which frees the days.
  async withdraw(actor, applicationId) {
    const id = applicationIdSchema.parse(applicationId);
    const app = await repo.getApplication(id);
    if (!app || app.campusId !== Number(actor.activeCampusId)) throw errors.notFound("The leave application was not found.");
    // Only the person who sent it takes it back (the approval engine lets only the sender withdraw a request): the employee for their own, HR for one HR sent.
    if (app.appliedBy !== actor.id) throw errors.notFound("The leave application was not found.");
    if (app.status !== "PENDING" || app.approvalRequestId == null || app.requestStatus !== "PENDING") throw errors.conflict("Only an application that is still waiting for approval can be withdrawn.");
    await approvalService.cancel(actor, app.approvalRequestId);
    return { ok: true };
  },

  // Cancels an APPROVED leave: the employee before its first day (a reason is optional), HR.LEAVE.CANCEL (campus-wide) any time with a reason. The debit rows are
  // reversed (new REVERSAL rows, nothing is edited), the days are freed and the application is CANCELLED.
  async cancel(actor, applicationId, input = {}) {
    const id = applicationIdSchema.parse(applicationId);
    const data = cancelLeaveSchema.parse(input);
    return withTransaction(async (conn) => {
      const app = await repo.getApplicationForUpdate(id, conn);
      if (!app || app.campusId !== Number(actor.activeCampusId)) throw errors.notFound("The leave application was not found.");
      const ctx = await repo.getEmploymentContext(app.employmentId, app.fromDate, conn);
      const own = actor.personId != null && ctx && Number(actor.personId) === ctx.personId;
      const beforeStart = Boolean(own) && campusToday() < app.fromDate;
      if (!beforeStart) {
        // After the leave started (or for someone else's leave) only HR with the campus-wide cancel right may cancel it, and must say why.
        const scope = await requireScope(actor, "HR.LEAVE.CANCEL").catch(() => null);
        if (!scope?.all) throw errors.forbidden();
      }
      // An approved leave; or one whose request was approved but whose debit has not been taken yet (the balance did not cover it): HR can close that one too.
      const debitPending = app.status === "PENDING" && app.requestStatus === "APPROVED";
      if (app.status !== "APPROVED" && !debitPending) throw errors.conflict("Only an approved leave can be cancelled.");
      if (!beforeStart && (data.reason ?? "").length < CANCEL_REASON_MIN) throw errors.validation("Enter the reason for cancelling.", { reason: ["Enter the reason for cancelling."] });
      await assertRangeOpenForEmployment(conn, app.employmentId, app.fromDate, app.toDate);
      const reversed = await leaveLedgerService.reverseDebits(conn, actor, { employmentId: app.employmentId, applicationId: app.id });
      await repo.deactivateDays(app.id, conn);
      await repo.setStatus(app.id, "CANCELLED", { cancelledAt: true, cancelledBy: actor.id, cancelReason: data.reason ?? null }, conn);
      const { ip } = await getRequestContext();
      await audit(actor, conn, ip, { entityId: app.id, eventType: "LEAVE_CANCELLED", summary: `Leave application ${applicationLabel(app.applicationNo, app.applicationYear)} cancelled`, newValues: { reversedRows: reversed, byEmployee: Boolean(own) } });
      return { ok: true, reversed };
    });
  },
};
