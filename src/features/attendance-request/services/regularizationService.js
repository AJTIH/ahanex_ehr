import "server-only";
import { requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { sequenceService } from "@/services/sequenceService";
import { approvalService } from "@/features/approval/services/approvalService";
import { monthBounds } from "@/features/attendance/rules/month-view";
import { readEmployeeMonth } from "@/features/attendance/services/attendanceMonthReader";
import * as creditRepository from "@/features/leave-balance/repositories/leaveCreditRepository";
import { monthName } from "@/features/leave-application/rules/leave-checks";
import { assertRangeOpenForEmployment } from "@/features/payroll/services/payrollLockGuard";
import { NUMBER_PREFIX, SEQUENCE_TYPES, requestLabel } from "@/features/attendance-request/constants/request-constants";
import { isHeadOfDepartment, loadLive, loadOwnEmployment, loadSettings, resolveOwnEmploymentId, stepsFor, todayOf } from "@/features/attendance-request/lib/build-request-context";
import * as repo from "@/features/attendance-request/repositories/attendanceRequestWriteRepository";
import { planRegularization } from "@/features/attendance-request/rules/regularization-checks";
import { regularizationSchema, requestIdSchema } from "@/features/attendance-request/validations/attendance-request-validation";

// Missed-punch regularisation requests (table attendance_regularizations, migration 0083): preview and send a request, the result of its approval (the request
// becomes APPROVED; the sheets then read the day as MPP) and withdraw. The rules are in rules/regularization-checks.js; the approval is the engine's (the kind is chosen
// by chooseMissedPunchKind: MISSED_PUNCH, _L2, _L3 or _MONTH, started with approvalService.start inside the same transaction as the request).
//
// Authorization: an employee asks for their OWN day only: the employment is found from the signed-in login's person, never from the request (D4). Approvers need no right.
const KIND = "regularization";
const ENTITY = "attendance_regularizations";

export const regularizationLabel = (no, year) => requestLabel(NUMBER_PREFIX.REGULARIZATION, year, no);

async function audit(actor, conn, ip, entry) {
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: ENTITY, ...entry }, conn);
}

// How the sheet reads `date` for this employee right now: { status, statusLabel, waitingLeave }. The same reader as My attendance, so the form and the sheet agree.
async function readDay(ctx, date, nowMs) {
  const bounds = monthBounds(date.slice(0, 7));
  const month = await readEmployeeMonth({
    campusId: ctx.campusId,
    header: { employmentId: ctx.employmentId, organizationId: ctx.organizationId, startedOn: ctx.startedOn, endedOn: ctx.endedOn },
    bounds,
    nowMs,
  });
  const row = month.rows.find((r) => r.date === date);
  return row ? { status: row.status, statusLabel: row.statusLabel, waitingLeave: row.waitingLeave } : { status: "NOT_JOINED", statusLabel: "Not joined", waitingLeave: false };
}

// The plan of a request: the policy checks plus the facts that belong to the service rather than the rules.
async function plan(actor, data, conn, nowMs) {
  const ctx = await loadOwnEmployment(actor, data.date, conn);
  const [settings, live, day] = await Promise.all([loadSettings(ctx), loadLive(KIND, ctx, data.date, conn), readDay(ctx, data.date, nowMs)]);
  const today = todayOf(nowMs);
  const isHead = await isHeadOfDepartment(ctx, today);
  const result = planRegularization({ today, nowMs, date: data.date, day, missing: data.missing, claimedIn: data.claimedIn, claimedOut: data.claimedOut, reason: data.reason, joinedOn: ctx.startedOn, isHead, live, settings });
  const errorsList = [...result.errors];
  if (ctx.endedOn && data.date > ctx.endedOn) errorsList.unshift({ code: "NOT_IN_SERVICE", message: "You were no longer in service on this day." });
  return { ctx, today, isHead, day, settings, result, errors: errorsList };
}

export const regularizationService = {
  // What would happen if this request were sent: the day as it reads now, the deadline, which request of the year it would be, and who will approve it. Writes nothing.
  async preview(actor, input, { nowMs = Date.now() } = {}) {
    await requirePermission(actor, "HR.MYATTEND.ACCESS");
    const data = regularizationSchema.parse(input);
    const built = await plan(actor, data, undefined, nowMs);
    const { ctx, result, settings } = built;
    const steps = await stepsFor(result.kind, ctx);
    const warnings = [];
    if (steps === null) warnings.push("No approval workflow has been created for this request yet, so it cannot be sent. Ask HR.");
    if (result.monthNth > settings.monthMax) warnings.push(`This is request ${result.monthNth} in ${monthName(data.date)}: management also has to approve it.`);
    if (built.isHead) warnings.push("As a head of department your request is approved by the Head of HR, IT and the SMO.");
    return {
      employee: { empNo: ctx.empNo, fullName: ctx.fullName },
      date: data.date,
      dayText: built.day.statusLabel,
      nth: result.nth,
      monthNth: result.monthNth,
      level1Max: settings.level1Max,
      limit: settings.level2Max,
      deadline: result.deadline,
      kind: result.kind,
      steps: steps ?? [],
      noWorkflow: steps === null,
      errors: [...built.errors.map((e) => e.message), ...(steps === null ? ["No approval workflow has been created for this request yet. Ask HR."] : [])],
      warnings,
    };
  },

  // Sends the request: in one transaction the employment is locked (two sends queue), the request is checked again, numbered, saved, the approval started and the
  // action audited. Returns { requestId, requestNo } (requestNo is the printed number, MP-<year>-<6 digits>).
  async submit(actor, input, { nowMs = Date.now() } = {}) {
    await requirePermission(actor, "HR.MYATTEND.ACCESS");
    const data = regularizationSchema.parse(input);
    const employmentId = await resolveOwnEmploymentId(actor); // outside the transaction: the lock below must be its FIRST statement
    try {
      return await withTransaction(async (conn) => {
        // The single serialisation point: two sends of one person queue here. Nothing may be read on this connection before it: under REPEATABLE READ the first plain
        // read fixes the snapshot, and a request the other send committed while this one waited would not be counted (the limits and the kind would be wrong).
        await creditRepository.lockEmployment(employmentId, conn);
        const built = await plan(actor, data, conn, nowMs);
        if (built.errors.length > 0) throw errors.validation(built.errors[0].message, { form: built.errors.map((e) => e.message) });
        const { ctx, result } = built;
        await assertRangeOpenForEmployment(conn, ctx.employmentId, data.date); // the shift date's payroll month must be open
        const year = Number(built.today.slice(0, 4));
        const number = await sequenceService.nextNumber(conn, { campusId: ctx.campusId, documentType: SEQUENCE_TYPES.REGULARIZATION, year });
        const requestId = await repo.insertRegularization(
          {
            campusId: ctx.campusId,
            no: number,
            year,
            employmentId: ctx.employmentId,
            employeeId: ctx.employeeId,
            organizationId: ctx.organizationId,
            departmentId: ctx.departmentId,
            shiftDate: data.date,
            missing: data.missing,
            claimedIn: data.claimedIn,
            claimedOut: data.claimedOut,
            reason: data.reason,
            approvalKind: result.kind,
            nthInYear: result.nth,
            nthInMonth: result.monthNth,
            appliedBy: actor.id,
          },
          conn,
        );
        const label = regularizationLabel(number, year);
        const started = await approvalService.start(conn, actor, {
          documentType: result.kind,
          subjectId: requestId,
          payload: { requestNo: label, date: data.date, missing: data.missing, claimedIn: data.claimedIn ?? null, claimedOut: data.claimedOut ?? null, nth: result.nth },
        });
        await repo.setApprovalRequest(KIND, requestId, started.requestId, conn);
        const { ip } = await getRequestContext();
        await audit(actor, conn, ip, {
          entityId: requestId,
          eventType: "REGULARIZATION_SENT",
          summary: `Missed-punch request ${label} sent for ${data.date}`,
          newValues: { employmentId: ctx.employmentId, date: data.date, missing: data.missing, kind: result.kind, nth: result.nth, monthNth: result.monthNth },
        });
        return { requestId, requestNo: label };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("There is already a request for this day.");
      throw error;
    }
  },

  // The approved action (the kinds' execution handler, its own transaction): the request becomes APPROVED, and the sheets read the day as MPP from then on. Idempotent.
  async applyApproved(conn, actor, request) {
    const found = await repo.getRequestForUpdate(KIND, Number(request.subject_id), conn);
    if (!found) throw errors.notFound("The request was not found.");
    if (found.status === "APPROVED") return;
    if (found.status !== "PENDING") throw errors.conflict("This request is no longer waiting for approval.");
    await assertRangeOpenForEmployment(conn, found.employmentId, found.date);
    await repo.setStatus(KIND, found.id, "APPROVED", { decided: true }, conn);
    const { ip } = await getRequestContext();
    await audit(actor, conn, ip, { entityId: found.id, eventType: "REGULARIZATION_APPROVED", summary: `Missed-punch request ${regularizationLabel(found.no, found.year)} approved` });
  },

  // The request ended without approval (rejected, returned, or withdrawn): the request follows and its day is free again. Idempotent.
  async onRequestClosed(conn, actor, request, outcome) {
    const found = await repo.getRequestForUpdate(KIND, Number(request.subject_id), conn);
    if (!found || found.status !== "PENDING") return;
    const status = { REJECTED: "REJECTED", RETURNED: "RETURNED", CANCELLED: "WITHDRAWN" }[outcome];
    if (!status) throw new Error(`Unknown outcome ${outcome}`);
    await assertRangeOpenForEmployment(conn, found.employmentId, found.date); // a rejection or a withdrawal also changes how the day reads
    await repo.setStatus(KIND, found.id, status, { decided: status !== "WITHDRAWN" }, conn);
    const { ip } = await getRequestContext();
    await audit(actor, conn, ip, { entityId: found.id, eventType: `REGULARIZATION_${status}`, summary: `Missed-punch request ${regularizationLabel(found.no, found.year)} ${status.toLowerCase()}` });
  },

  // The sender takes back a request that is still waiting. The engine ends the approval request and tells the close handler, which frees the day.
  async withdraw(actor, requestId) {
    await requirePermission(actor, "HR.MYATTEND.ACCESS");
    const id = requestIdSchema.parse(requestId);
    const found = await repo.getRequest(KIND, id);
    if (!found || found.campusId !== Number(actor.activeCampusId) || found.appliedBy !== actor.id) throw errors.notFound("The request was not found.");
    if (found.status !== "PENDING" || found.approvalRequestId == null || found.requestStatus !== "PENDING") throw errors.conflict("Only a request that is still waiting for approval can be withdrawn.");
    await approvalService.cancel(actor, found.approvalRequestId);
    return { ok: true };
  },
};

