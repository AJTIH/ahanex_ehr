import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { auditService } from "@/services/auditService";
import { subtreeIds } from "@/features/attendance/services/teamAttendanceCore";
import { campusToday } from "@/features/employee/rules/termRules";
import { FINALISE_ENABLED } from "@/features/payroll/constants/payroll-constants";
import { arrangeDepartments, departmentInScope } from "@/features/payroll/rules/department-scope";
import { isRunnableMonth, monthBoundsOf } from "@/features/payroll/rules/month";
import { nextStatus } from "@/features/payroll/rules/period-state";
import * as payrollDepartmentRepository from "@/features/payroll/repositories/payrollDepartmentRepository";
import * as payrollPeriodRepository from "@/features/payroll/repositories/payrollPeriodRepository";
import * as payrollRunRepository from "@/features/payroll/repositories/payrollRunRepository";
import { departmentCovered } from "@/features/payroll/services/payrollDepartmentScope";
import { payrollPrecheckService } from "@/features/payroll/services/payrollPrecheckService";
import { cancelPeriodSchema, startManySchema, startPeriodSchema } from "@/features/payroll/validations/payroll-validation";

const ENTITY = "payroll_periods";
const EXISTS = "A payroll run already exists for this department and month.";
const BUSY = "Another change is in progress for this department and month. Please try again.";
const NO_RUN = "There is no payroll run for this department and month.";
const NO_PEOPLE = "Nobody is paid from this department in this month, so there is nothing to run.";
const START_FAILED = "Something went wrong while starting this department. Nothing was started for it.";
const NOT_TRIED_EARLIER = "Not tried because an earlier department failed.";
const NOT_TRIED_IN_A_ROW = "Not tried because several departments failed in a row.";
const MAX_FAILURES_IN_A_ROW = 3; // a database outage must not run through every department

// Thrown inside the start transaction to roll the freshly inserted period row back when the pre-check blocks; caught outside.
const blocked = (blockers, warnings) => Object.assign(new Error("Payroll pre-check blocked."), { blocked: { blockers, warnings } });

// PAYROLL.RUN within the department's scope: campus-wide, the department's organization, or a department scope on it or on an ancestor (the department
// and its child departments, departmentCovered; design-hr-payroll-by-department 4.7); the department must belong to the actor's campus. A refusal by scope
// is audited.
// It runs on the POOL, BEFORE a transaction is opened: the department read is a plain (consistent) SELECT, and under REPEATABLE READ the first plain read of a
// transaction fixes the transaction's read view (see the comment in start). Never pass it a transaction's connection.
async function authorizeRun(actor, departmentId) {
  const scope = await requireScope(actor, "PAYROLL.RUN");
  const department = await payrollPeriodRepository.findDepartment(departmentId);
  if (!department || department.campusId !== Number(actor.activeCampusId)) throw errors.notFound("Department not found.");
  if (!(await departmentCovered(actor, scope, department))) {
    const { ip } = await getRequestContext();
    await auditService.recordSafe({ actorUserId: actor.id, campusId: actor.activeCampusId ?? null, ipAddress: ip, eventType: "PERMISSION_DENIED", entityType: ENTITY, entityId: departmentId, summary: "Denied PAYROLL.RUN (the department is outside the user's scope)" });
    throw errors.forbidden();
  }
  return department;
}

// One audit row per change: ids, the action and the month. NEVER an amount, a total or a percentage.
async function audit(actor, conn, { eventType, periodId, summary, values }) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, eventType, entityType: ENTITY, entityId: periodId, summary, newValues: values }, conn);
}

// The departments "Start all" works on, depth-first: those of the organization that the actor's PAYROLL.RUN scope covers (the same read and filter as the
// screen's department list, payrollReviewService.screenOptions: payroll's own scoped department read, inactive departments included, then
// departmentInScope); or, with a departmentId, that department (and, with includeChildren, the departments below it, never its siblings) if the scope covers
// it. A department outside the scope is simply not in the list: it is never touched and never audited as a denial. Runs on the pool, before any transaction.
// An INACTIVE department is a target only when it pays someone in the month (a department closed at the end of October still runs October). One that pays
// nobody is dropped HERE, before the target list is built, so it is in none of the result lists and every target still ends in exactly one. The count is
// the per-department count startOne uses (one statement per INACTIVE department of the selection; closed departments are few; active ones cost nothing here).
async function startTargets(actor, scope, { organizationId, departmentId, includeChildren, month }) {
  const scoped = await payrollDepartmentRepository.listScopedDepartments(Number(actor.activeCampusId), scope);
  const whole = arrangeDepartments(scoped);
  const covered = arrangeDepartments(scoped.filter((d) => departmentInScope(scope, d, whole)));
  const chosen = departmentId == null ? null : new Set(includeChildren ? subtreeIds(covered, departmentId) : [departmentId]);
  const selected = covered.filter((d) => d.organizationId === organizationId && (chosen === null || chosen.has(d.id)));
  const targets = [];
  for (const department of selected) {
    if (department.isActive || (await payrollRunRepository.countEmployeesForDepartment({ departmentId: department.id, month })) > 0) targets.push(department);
  }
  return targets;
}

// One target of "Start all": -> { skipped: reason } (nobody to pay, or a conflict / a vanished department: the friendly sentence), { periodId } (started) or
// { blockers } (blocked). Anything else is unexpected and is rethrown for the caller to classify.
async function startOne(actor, departmentId, month) {
  try {
    if ((await payrollRunRepository.countEmployeesForDepartment({ departmentId, month })) === 0) return { skipped: NO_PEOPLE }; // no row is ever written for it
    const outcome = await payrollPeriodService.start(actor, { departmentId, month });
    return outcome.periodId ? { periodId: outcome.periodId } : { blockers: outcome.blockers };
  } catch (error) {
    if (error instanceof AppError && (error.code === "CONFLICT" || error.code === "NOT_FOUND")) return { skipped: error.message };
    throw error;
  }
}

export const payrollPeriodService = {
  // Starting freezes the department's month. Returns { periodId, blockers, warnings }; when the pre-check finds blockers, periodId is null and nothing is written.
  async start(actor, input) {
    const { departmentId, month } = startPeriodSchema.parse(input);
    if (!monthBoundsOf(month)) throw errors.validation("Choose a month.");
    if (!isRunnableMonth(month, campusToday().slice(0, 7))) throw errors.validation("Payroll can be run only after the month has ended.");
    const { campusId, organizationId } = await authorizeRun(actor, departmentId); // on the pool, before the transaction (see below)
    try {
      return await withTransaction(async (conn) => {
        // The first statement on this connection is the LOCKING read of the period key: a locking read does not fix the read view. Nothing may read through
        // `conn` with a plain SELECT before insertLocked. Under REPEATABLE READ the first plain read of a transaction fixes its read view; the lock insert
        // waits for in-flight writers (the guard's FOR SHARE gap locks), and once it is granted they have committed. The pre-check's plain reads below are
        // then the first ones, so their read view is taken after that commit and sees what the writer wrote (a leave submitted a moment ago). A plain read
        // before the insert would pin an older view and the pre-check would miss it.
        const existing = await payrollPeriodRepository.findPeriodForUpdate(departmentId, month, conn);
        if (existing) throw errors.conflict(EXISTS);
        nextStatus(null, "START");
        // Insert the lock FIRST (see above).
        const periodId = await payrollPeriodRepository.insertLocked({ campusId, organizationId, departmentId, month, startedBy: actor.id }, conn);
        // lockOtherMonths: the department's other Locked months are read with a locking read, so two concurrent starts of different months of one department
        // cannot both pass "another month is still locked" (their lock rows do not collide on the unique key, and a plain read would miss the other's uncommitted row).
        const { blockers, warnings } = await payrollPrecheckService.run(conn, { departmentId, month, lockOtherMonths: true });
        if (blockers.length > 0) throw blocked(blockers, warnings); // rolls the period row back; nothing else was written
        await payrollPeriodRepository.insertEvent({ periodId, campusId, organizationId, departmentId, month, event: "STARTED", actorId: actor.id }, conn);
        await audit(actor, conn, { eventType: "CREATE", periodId, summary: `Payroll run started for ${month}`, values: { organizationId, departmentId, month, action: "payroll.period.started" } });
        return { periodId, blockers: [], warnings };
      });
    } catch (error) {
      // The UNIQUE key (two clicks, two tabs) or a lock wait: another start got there first.
      if (error?.blocked) return { periodId: null, blockers: error.blocked.blockers, warnings: error.blocked.warnings };
      if (isDuplicateEntryError(error)) throw errors.conflict(EXISTS);
      if (error?.code === "ER_LOCK_DEADLOCK" || error?.code === "ER_LOCK_WAIT_TIMEOUT") throw errors.conflict(BUSY);
      throw error;
    }
  },

  // "Start all clean departments" (design-hr-payroll-by-department 4.5): starts the month for every target department (startTargets) that pays someone, ONE AT A
  // TIME through start(), so every rule, audit row and conflict handling of a single start is reused and each department commits (or rolls back) in its own
  // transaction. A department that pays nobody in the month is skipped and gets no row. Returns
  //   { started: [{ departmentId, periodId }], blocked: [{ departmentId, blockers }], skipped: [{ departmentId, reason }] }
  // and EVERY target is in exactly one of these three lists. blocked = the pre-check found something HR can fix (the department stays Open); skipped = nothing to run,
  // a conflict that is not HR's to fix here (the department already has a run, another change is in progress, the department is gone), or a department that
  // could not be started or was not tried (see below): the reason is a plain sentence. One department's outcome never stops or undoes the others.
  // An UNEXPECTED error in one department (not a conflict or a missing department) marks THAT department failed and the batch goes on with the next one; the
  // departments already started stay started (each committed on its own). The batch stops early only when it must: a permission refusal (FORBIDDEN, UNAUTHENTICATED:
  // the right was taken away mid-run) stops it at once, and so do MAX_FAILURES_IN_A_ROW unexpected failures in a row (a database outage must not run through
  // every department). Every department after the stop is listed in skipped as not tried. The result then also carries, only when something unexpected happened:
  //   failed:   [{ departmentId, reason }]   the departments that failed (also in skipped, with the same reason)
  //   notTried: [departmentId, ...]          the departments never attempted because the batch stopped (also in skipped); absent when none
  // The real errors go to the server log (never to the result). No audit row beyond the one each start writes.
  async startMany(actor, input) {
    const { organizationId, departmentId, includeChildren, month } = startManySchema.parse(input);
    if (!monthBoundsOf(month)) throw errors.validation("Choose a month.");
    if (!isRunnableMonth(month, campusToday().slice(0, 7))) throw errors.validation("Payroll can be run only after the month has ended.");
    const scope = await requireScope(actor, "PAYROLL.RUN");
    const targets = await startTargets(actor, scope, { organizationId, departmentId, includeChildren, month });
    const result = { started: [], blocked: [], skipped: [] };
    let failuresInARow = 0;
    for (const [index, department] of targets.entries()) {
      let outcome;
      try {
        outcome = await startOne(actor, department.id, month);
      } catch (error) {
        logger.error("Payroll start all: a department could not be started", { departmentId: department.id, month, error });
        const reason = error instanceof AppError ? error.message : START_FAILED; // an AppError message is plain English; anything else never reaches the screen
        result.skipped.push({ departmentId: department.id, reason });
        (result.failed ??= []).push({ departmentId: department.id, reason });
        failuresInARow += 1;
        const refused = error instanceof AppError && (error.code === "FORBIDDEN" || error.code === "UNAUTHENTICATED");
        if (refused || failuresInARow >= MAX_FAILURES_IN_A_ROW) {
          const rest = targets.slice(index + 1);
          if (rest.length > 0) {
            result.notTried = rest.map((d) => d.id);
            for (const d of rest) result.skipped.push({ departmentId: d.id, reason: refused ? NOT_TRIED_EARLIER : NOT_TRIED_IN_A_ROW });
          }
          break;
        }
        continue;
      }
      failuresInARow = 0; // only failures IN A ROW stop the batch
      if (outcome.skipped) result.skipped.push({ departmentId: department.id, reason: outcome.skipped });
      else if (outcome.periodId) result.started.push({ departmentId: department.id, periodId: outcome.periodId });
      else result.blocked.push({ departmentId: department.id, blockers: outcome.blockers });
    }
    return result;
  },

  // Cancel releases the department's month. A running job is only asked to stop: it deletes the period at its next chunk boundary.
  async cancel(actor, input) {
    const { departmentId, month, reason } = cancelPeriodSchema.parse(input);
    await authorizeRun(actor, departmentId); // on the pool, before the transaction, as in start
    return withTransaction(async (conn) => {
      const period = await payrollPeriodRepository.findPeriodForUpdate(departmentId, month, conn);
      if (!period) throw errors.conflict(NO_RUN);
      const { campusId, organizationId } = period; // the row's own campus and organization: the history matches the lock it describes
      nextStatus(period.status, "CANCEL"); // FINALISED: conflict
      if (period.cancelRequested) throw errors.conflict("This payroll run is already being cancelled.");
      await payrollPeriodRepository.setCancelRequested(period.id, conn);
      const deleted = period.jobState !== "RUNNING";
      if (deleted) await payrollPeriodRepository.deleteOpenable(period.id, conn);
      await payrollPeriodRepository.insertEvent({ periodId: period.id, campusId, organizationId, departmentId, month, event: "CANCELLED", actorId: actor.id, reason }, conn);
      await audit(actor, conn, { eventType: deleted ? "DELETE" : "UPDATE", periodId: period.id, summary: `Payroll run cancelled for ${month}`, values: { organizationId, departmentId, month, action: "payroll.period.cancelled" } });
      return { periodId: period.id };
    });
  },

  async finalise() {
    if (!FINALISE_ENABLED) throw errors.validation("Finalise is available after the statutory deductions are built.");
    throw errors.validation("Finalise is not available yet.");
  },
};
