import "server-only";
import { requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { sequenceService } from "@/services/sequenceService";
import { approvalService } from "@/features/approval/services/approvalService";
import * as creditRepository from "@/features/leave-balance/repositories/leaveCreditRepository";
import * as leaveApplicationRepository from "@/features/leave-application/repositories/leaveApplicationRepository";
import { leaveDayReadService } from "@/features/leave-application/services/leaveDayReadService";
import * as rosterRepository from "@/features/roster/repositories/rosterRepository";
import { rosterReadService } from "@/features/roster/services/rosterReadService";
import { assertRangeOpenForEmployment } from "@/features/payroll/services/payrollLockGuard";
import { NUMBER_PREFIX, SEQUENCE_TYPES, requestLabel } from "@/features/attendance-request/constants/request-constants";
import { isHeadOfDepartment, loadLive, loadOwnEmployment, loadSettings, resolveOwnEmploymentId, stepsFor, todayOf } from "@/features/attendance-request/lib/build-request-context";
import * as repo from "@/features/attendance-request/repositories/attendanceRequestWriteRepository";
import { chooseOneHourKind, planOneHour } from "@/features/attendance-request/rules/one-hour-checks";
import { cancelPermissionSchema, oneHourSchema, requestIdSchema } from "@/features/attendance-request/validations/attendance-request-validation";

// One-hour permissions (table one_hour_permissions, migration 0083): preview and send a request to leave the last hour of a working day early, the result of its approval
// (APPROVED; the sheets then excuse leaving in that hour and read the day as OHP), withdraw, and cancel an approved one before its day. The rules are in
// rules/one-hour-checks.js; the approval is the engine's (kind ONE_HOUR: the incharge, or the HoD when there is none; kind ONE_HOUR_HEAD for a head of department's own request).
//
// Authorization: an employee asks for their OWN day only: the employment is found from the signed-in login's person, never from the request. Approvers need no right.
const KIND = "oneHour";
const ENTITY = "one_hour_permissions";

export const permissionLabel = (no, year) => requestLabel(NUMBER_PREFIX.ONE_HOUR, year, no);

async function audit(actor, conn, ip, entry) {
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: ENTITY, ...entry }, conn);
}

// What the duty plan and the leave say about `date`: { dayKind ('WORK' | 'WEEKLY_OFF' | 'OTHER_OFF' | 'HOLIDAY' | 'NONE'), shift: { endTime, crossesMidnight } | null, hasLeave }.
// A published roster entry decides; with none, a holiday of the calendar is a holiday (as the attendance sheet reads it).
async function readDay(ctx, date) {
  const [days, holidays, leaveBy] = await Promise.all([
    rosterReadService.getPublishedDays(ctx.employmentId, date, date),
    rosterRepository.listHolidays(ctx.campusId, ctx.organizationId, date, date),
    leaveDayReadService.listForMany([ctx.employmentId], date, date),
  ]);
  const entry = days[0];
  const dayKind = entry?.kind ?? (holidays.length > 0 ? "HOLIDAY" : "NONE");
  const shift = entry?.kind === "WORK" ? { endTime: entry.endTime, crossesMidnight: Boolean(entry.crossesMidnight) || entry.endTime <= entry.startTime } : null;
  return { dayKind, shift, hasLeave: (leaveBy.get(ctx.employmentId) ?? []).length > 0 };
}

async function plan(actor, data, conn, nowMs) {
  const ctx = await loadOwnEmployment(actor, data.date, conn);
  const [settings, live, day] = await Promise.all([loadSettings(ctx), loadLive(KIND, ctx, data.date, conn), readDay(ctx, data.date)]);
  const today = todayOf(nowMs);
  const isHead = await isHeadOfDepartment(ctx, today);
  const result = planOneHour({ today, nowMs, date: data.date, dayKind: day.dayKind, shift: day.shift, hasLeave: day.hasLeave, reason: data.reason, joinedOn: ctx.startedOn, live, settings });
  const errorsList = [...result.errors];
  if (ctx.endedOn && data.date > ctx.endedOn) errorsList.unshift({ code: "NOT_IN_SERVICE", message: "You were no longer in service on this day." });
  return { ctx, today, settings, result, isHead, kind: chooseOneHourKind(isHead), errors: errorsList };
}

export const oneHourService = {
  // What would happen if this permission were asked for: the permitted hour, which one of the year and the month it would be, and who will approve it. Writes nothing.
  async preview(actor, input, { nowMs = Date.now() } = {}) {
    await requirePermission(actor, "HR.MYATTEND.ACCESS");
    const data = oneHourSchema.parse(input);
    const { ctx, result, settings, isHead, kind, errors: planErrors } = await plan(actor, data, undefined, nowMs);
    const steps = await stepsFor(kind, ctx);
    return {
      employee: { empNo: ctx.empNo, fullName: ctx.fullName },
      date: data.date,
      nth: result.nth,
      monthNth: result.monthNth,
      limit: settings.perYear,
      monthLimit: settings.perMonth,
      period: result.period,
      shiftEnd: result.shiftEnd,
      permittedFrom: result.permittedFrom,
      permittedTo: result.permittedTo,
      steps: steps ?? [],
      noWorkflow: steps === null,
      errors: [...planErrors.map((e) => e.message), ...(steps === null ? ["No approval workflow has been created for this request yet. Ask HR."] : [])],
      warnings: ["It only takes effect if you have punched in that day: it cannot be taken before you report for duty.", ...(isHead ? ["As a head of department your request does not go to the incharge of your department: HR decides who approves it."] : [])],
    };
  },

  // Sends the permission request: in one transaction the employment is locked, the request is checked again, numbered, saved, the approval started and the action
  // audited. Returns { requestId, requestNo } (OH-<year>-<6 digits>).
  async submit(actor, input, { nowMs = Date.now() } = {}) {
    await requirePermission(actor, "HR.MYATTEND.ACCESS");
    const data = oneHourSchema.parse(input);
    const employmentId = await resolveOwnEmploymentId(actor); // outside the transaction: the lock below must be its FIRST statement
    try {
      return await withTransaction(async (conn) => {
        // Two sends of one person queue here; nothing may be read on this connection before the lock (REPEATABLE READ takes its snapshot at the first plain read).
        await creditRepository.lockEmployment(employmentId, conn);
        const built = await plan(actor, data, conn, nowMs);
        if (built.errors.length > 0) throw errors.validation(built.errors[0].message, { form: built.errors.map((e) => e.message) });
        const { ctx, result, kind } = built;
        await assertRangeOpenForEmployment(conn, ctx.employmentId, data.date); // the permission day's payroll month must be open
        const year = Number(built.today.slice(0, 4));
        const number = await sequenceService.nextNumber(conn, { campusId: ctx.campusId, documentType: SEQUENCE_TYPES.ONE_HOUR, year });
        const requestId = await repo.insertPermission(
          {
            campusId: ctx.campusId,
            no: number,
            year,
            employmentId: ctx.employmentId,
            employeeId: ctx.employeeId,
            organizationId: ctx.organizationId,
            departmentId: ctx.departmentId,
            permissionDate: data.date,
            shiftEnd: result.shiftEnd,
            permittedFrom: result.permittedFrom,
            permittedTo: result.permittedTo,
            reason: data.reason,
            nthInYear: result.nth,
            nthInMonth: result.monthNth,
            appliedBy: actor.id,
          },
          conn,
        );
        const label = permissionLabel(number, year);
        const started = await approvalService.start(conn, actor, {
          documentType: kind,
          subjectId: requestId,
          payload: { requestNo: label, date: data.date, permittedFrom: result.permittedFrom, permittedTo: result.permittedTo, nth: result.nth },
        });
        await repo.setApprovalRequest(KIND, requestId, started.requestId, conn);
        const { ip } = await getRequestContext();
        await audit(actor, conn, ip, {
          entityId: requestId,
          eventType: "ONE_HOUR_SENT",
          summary: `One-hour permission ${label} requested for ${data.date}`,
          newValues: { employmentId: ctx.employmentId, date: data.date, kind, permittedFrom: result.permittedFrom, permittedTo: result.permittedTo, nth: result.nth, monthNth: result.monthNth },
        });
        return { requestId, requestNo: label };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("There is already a permission for this day.");
      throw error;
    }
  },

  // The approved action (the kind's execution handler, its own transaction): the request becomes APPROVED. Idempotent.
  async applyApproved(conn, actor, request) {
    const found = await repo.getRequestForUpdate(KIND, Number(request.subject_id), conn);
    if (!found) throw errors.notFound("The request was not found.");
    if (found.status === "APPROVED") return;
    if (found.status !== "PENDING") throw errors.conflict("This request is no longer waiting for approval.");
    await assertRangeOpenForEmployment(conn, found.employmentId, found.date);
    await repo.setStatus(KIND, found.id, "APPROVED", { decided: true }, conn);
    const { ip } = await getRequestContext();
    await audit(actor, conn, ip, { entityId: found.id, eventType: "ONE_HOUR_APPROVED", summary: `One-hour permission ${permissionLabel(found.no, found.year)} approved` });
  },

  // The request ended without approval (rejected, returned, or withdrawn): the request follows and its day and its place in the limits are free again. Idempotent.
  async onRequestClosed(conn, actor, request, outcome) {
    const found = await repo.getRequestForUpdate(KIND, Number(request.subject_id), conn);
    if (!found || found.status !== "PENDING") return;
    const status = { REJECTED: "REJECTED", RETURNED: "RETURNED", CANCELLED: "WITHDRAWN" }[outcome];
    if (!status) throw new Error(`Unknown outcome ${outcome}`);
    await assertRangeOpenForEmployment(conn, found.employmentId, found.date);
    await repo.setStatus(KIND, found.id, status, { decided: status !== "WITHDRAWN" }, conn);
    const { ip } = await getRequestContext();
    await audit(actor, conn, ip, { entityId: found.id, eventType: `ONE_HOUR_${status}`, summary: `One-hour permission ${permissionLabel(found.no, found.year)} ${status.toLowerCase()}` });
  },

  // The sender takes back a request that is still waiting.
  async withdraw(actor, requestId) {
    await requirePermission(actor, "HR.MYATTEND.ACCESS");
    const id = requestIdSchema.parse(requestId);
    const found = await repo.getRequest(KIND, id);
    if (!found || found.campusId !== Number(actor.activeCampusId) || found.appliedBy !== actor.id) throw errors.notFound("The request was not found.");
    if (found.status !== "PENDING" || found.approvalRequestId == null || found.requestStatus !== "PENDING") throw errors.conflict("Only a request that is still waiting for approval can be withdrawn.");
    await approvalService.cancel(actor, found.approvalRequestId);
    return { ok: true };
  },

  // The employee cancels an APPROVED permission before its day (the place in the limits is free again). A reason is optional.
  async cancel(actor, requestId, input = {}, { nowMs = Date.now() } = {}) {
    await requirePermission(actor, "HR.MYATTEND.ACCESS");
    const id = requestIdSchema.parse(requestId);
    const data = cancelPermissionSchema.parse(input);
    return withTransaction(async (conn) => {
      const found = await repo.getRequestForUpdate(KIND, id, conn);
      if (!found || found.campusId !== Number(actor.activeCampusId)) throw errors.notFound("The request was not found.");
      const ctx = await leaveApplicationRepository.getEmploymentContext(found.employmentId, found.date, conn);
      if (!ctx || actor.personId == null || Number(actor.personId) !== ctx.personId) throw errors.notFound("The request was not found."); // only the employee's own
      if (found.status !== "APPROVED") throw errors.conflict("Only an approved permission can be cancelled.");
      if (todayOf(nowMs) >= found.date) throw errors.conflict("A permission can be cancelled only before its day.");
      await assertRangeOpenForEmployment(conn, found.employmentId, found.date);
      await repo.setStatus(KIND, found.id, "CANCELLED", { cancelledAt: true, cancelledBy: actor.id, cancelReason: data.reason ?? null }, conn);
      const { ip } = await getRequestContext();
      await audit(actor, conn, ip, { entityId: found.id, eventType: "ONE_HOUR_CANCELLED", summary: `One-hour permission ${permissionLabel(found.no, found.year)} cancelled` });
      return { ok: true };
    });
  },
};
