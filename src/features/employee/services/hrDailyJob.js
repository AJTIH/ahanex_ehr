import "server-only";
import { withTransaction } from "@/lib/db/transaction";
import * as employmentRepository from "@/features/employee/repositories/employmentRepository";
import * as probationRepository from "@/features/employee/repositories/probationRepository";
import * as scheduledTermRepository from "@/features/employee/repositories/scheduledTermRepository";
import * as jobRunRepository from "@/features/employee/repositories/jobRunRepository";
import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { scheduledTermService } from "@/features/employee/services/scheduledTermService";
import { hrPolicyService } from "@/features/hr-policy/services/hrPolicyService";
import { employmentService } from "@/features/employee/services/employmentService";
import { probationService } from "@/features/employee/services/probationService";
import { campusToday, daysBetween } from "@/features/employee/rules/termRules";
import { isMonthLockedError } from "@/features/payroll/services/payrollLockGuard";

// The daily HR worker's three actions (doc/plan/design-hr-automation.md). Worker-only: no permission checks, the System actor is
// { id: null, activeCampusId }. Every row is its own transaction, so one bad row never blocks the rest. Policy is read once per
// campus run (getPolicy is global and cached, so this is cheap). Nothing here touches a Contract with no approved row.

export const JOB_NAME = "hr-daily";
const STALE_DAYS = 30; // a renewal due more than this many days ago is never executed: a person must look at it
const STALE_REASON = "Not run in time (more than 30 days after its start date)";
const TERM_CHANGED_REASON = "Term changed before the start date";
const REASON_MAX = 200; // employee_scheduled_terms.reason is VARCHAR(200)

const clip = (text) => String(text ?? "Unknown error").slice(0, REASON_MAX);
const messageOf = (error) => clip(error?.message ?? error);
const GENERIC_REASON = "Unexpected error - see the worker log";
// HR reads the reason on the Renewals page: only a business refusal (AppError) may show its text, anything else (SQL, lock timeouts) stays in the log.
const reasonOf = (error) => (error instanceof AppError ? messageOf(error) : GENERIC_REASON);

// One scheduled renewal, ONE transaction. Lock order = the manual path's: the TERM first, then the scheduled row.
// Returns "done" | "failed" | "cancelled" | "skipped" (the row was no longer PENDING: nothing to do).
async function executeScheduledRow(row, today, actor) {
  const marks = scheduledTermService;
  return withTransaction(async (conn) => {
    const term = await employmentRepository.getTermForUpdate(row.employee_id, conn);
    const fresh = await scheduledTermRepository.getForUpdate(row.id, conn); // HR may have cancelled it since the list was read
    if (!fresh || fresh.status !== "PENDING") return "skipped";
    if (!term || term.status !== "ACTIVE") {
      return (await marks.markCancelledBySystem(conn, actor, fresh, TERM_CHANGED_REASON)) ? "cancelled" : "skipped";
    }
    if (daysBetween(fresh.term_start, today) > STALE_DAYS) {
      return (await marks.markFailedBySystem(conn, actor, fresh, STALE_REASON)) ? "failed" : "skipped";
    }
    const result = await employmentService.issueNextTerm(conn, actor, {
      employeeId: fresh.employee_id,
      action: fresh.action,
      categoryId: fresh.category_id,
      termStart: fresh.term_start,
      scheduledTermId: fresh.id,
    });
    if (!(await marks.markDoneBySystem(conn, actor, fresh, result.employeeId))) throw new Error("The scheduled renewal was no longer pending.");
    return "done";
  });
}

async function runScheduledRenewals(campusId, today, actor, summary) {
  const due = await scheduledTermRepository.listDue(today, campusId);
  for (const row of due) {
    try {
      const outcome = await executeScheduledRow(row, today, actor);
      if (outcome === "done") summary.renewalsDone += 1;
      else if (outcome === "cancelled") summary.renewalsCancelled += 1;
      else if (outcome === "failed") summary.renewalsFailed += 1;
    } catch (error) {
      // A payroll month that is Locked / Finalised (design section 8): nothing was written; the row stays PENDING and a later run tries again.
      if (isMonthLockedError(error)) {
        summary.renewalsDeferred += 1;
        continue;
      }
      // The row's transaction rolled back. Record the failure in a new one, only while the row is still PENDING.
      summary.renewalsFailed += 1;
      if (!(error instanceof AppError)) logger.error("HR daily job: scheduled renewal failed", { error, scheduledTermId: row.id });
      try {
        await withTransaction((conn) => scheduledTermService.markFailedBySystem(conn, actor, row, reasonOf(error)));
      } catch (recordError) {
        console.error(`HR daily job: could not record the failure of scheduled renewal ${row.id}: ${messageOf(recordError)}`);
      }
    }
  }
}

async function runProbationAutoConfirm(campusId, today, actor, policy, summary) {
  const candidates = await probationRepository.listAutoConfirmCandidates(campusId, policy.probationAutoConfirmDays, today);
  for (const candidate of candidates) {
    try {
      const done = await withTransaction((conn) => probationService.autoConfirm(conn, actor, { employeeId: candidate.employee_id, confirmedOn: candidate.ends_on }));
      if (done) summary.confirmed += 1;
    } catch (error) {
      summary.confirmFailed += 1;
      console.error(`HR daily job: probation auto-confirm failed for employee ${candidate.employee_id}: ${messageOf(error)}`);
    }
  }
}

async function runTraineeAutoClose(campusId, today, actor, summary) {
  const expired = await employmentRepository.listExpiredTraineeTerms(campusId, today);
  for (const term of expired) {
    try {
      await withTransaction((conn) => employmentService.endEmployment(conn, actor, { employeeId: term.employee_id, leftOn: term.term_end, reason: "COMPLETED" }));
      summary.closed += 1;
    } catch (error) {
      if (isMonthLockedError(error)) {
        summary.closeDeferred += 1; // payroll month locked: nothing written, the term is listed again by a later run
        continue;
      }
      summary.closeFailed += 1;
      console.error(`HR daily job: trainee auto-close failed for employee ${term.employee_id}: ${messageOf(error)}`);
    }
  }
  summary.skippedNoEnd += await employmentRepository.countOpenEndedTraineeTerms(campusId); // Trainee / NATS terms with no end date: only counted
}

// Runs the day's job once. Returns { ran: false } when today's run already exists (a second tick or process); otherwise
// { ran: true, summary, status } with status OK | PARTIAL (some row failed) | FAILED (an unexpected error aborted the run).
export async function runHrDaily({ now = new Date() } = {}) {
  const today = campusToday(now);
  const runId = await jobRunRepository.claimRun(JOB_NAME, today);
  if (runId === null) return { ran: false };

  const summary = { renewalsDone: 0, renewalsFailed: 0, renewalsCancelled: 0, confirmed: 0, closed: 0, skippedNoEnd: 0, confirmFailed: 0, closeFailed: 0, renewalsDeferred: 0, closeDeferred: 0 };
  let status = "OK";
  let errorMessage = null;
  try {
    for (const campusId of await jobRunRepository.listActiveCampusIds()) {
      const actor = { id: null, activeCampusId: campusId };
      const policy = await hrPolicyService.getPolicy();
      if (policy.autoRenewEnabled) await runScheduledRenewals(campusId, today, actor, summary);
      if (policy.probationAutoConfirmEnabled) await runProbationAutoConfirm(campusId, today, actor, policy, summary);
      if (policy.autoCloseTraineeEnabled) await runTraineeAutoClose(campusId, today, actor, summary);
    }
    const failedRows = summary.renewalsFailed + summary.confirmFailed + summary.closeFailed;
    if (failedRows > 0) {
      status = "PARTIAL";
      errorMessage = `${failedRows} row(s) failed`;
    }
  } catch (error) {
    status = "FAILED";
    errorMessage = String(error?.message ?? error).slice(0, 500);
    console.error(`HR daily job aborted: ${errorMessage}`);
  }
  const { renewalsDone, renewalsFailed, renewalsCancelled, confirmed, closed, skippedNoEnd, confirmFailed, closeFailed } = summary; // counts only, never personal data
  const counts = { renewalsDone, renewalsFailed, renewalsCancelled, confirmed, closed, skippedNoEnd, confirmFailed, closeFailed };
  // Rows deferred by a Locked / Finalised payroll month are counted only when there are any (they are not failures).
  if (summary.renewalsDeferred > 0) counts.renewalsDeferred = summary.renewalsDeferred;
  if (summary.closeDeferred > 0) counts.closeDeferred = summary.closeDeferred;
  await jobRunRepository.finishRun(runId, { status, summary: counts, errorMessage });
  return { ran: true, summary: counts, status };
}
