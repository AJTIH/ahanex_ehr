import "server-only";
import { withTransaction } from "@/lib/db/transaction";
import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { auditService } from "@/services/auditService";
import { CHUNK_SIZE } from "@/features/payroll/constants/payroll-constants";
import * as payrollPeriodRepository from "@/features/payroll/repositories/payrollPeriodRepository";
import * as payrollRunRepository from "@/features/payroll/repositories/payrollRunRepository";
import { payrollCalcService } from "@/features/payroll/services/payrollCalcService";

// The payroll run as a background job (design 4.3 and 9; plan Task 7). Worker-only (worker/payroll-worker.js): no permission check, the actor is System.
// One call of runNext() does ONE step of ONE period and returns { ran: true }, or { ran: false } when nothing is waiting:
//
//   1. claim    (short transaction) the oldest LOCKED period whose job is QUEUED or RUNNING, or that has a cancel request in any job state, row-locked
//               FOR UPDATE SKIP LOCKED (a period another transaction holds is passed over; FAILED / DONE without a cancel request is never picked again).
//               A cancel request -> the period is removed (items, lines, row) and the step ends. A counting / listing error -> FAILED. QUEUED -> RUNNING with
//               employees_total. The next CHUNK_SIZE terms after the highest employee id already stored are read (the resume point: a restart never starts over).
//               No term left -> DONE.
//   2. calculate the chunk (payrollCalcService.calculateEmployees), outside any transaction: it only reads.
//   3. write    (one transaction per chunk) the period row is locked again and re-read: removed, no longer RUNNING -> nothing is written; cancel requested ->
//               the period is removed. Otherwise the lines and items are stored (a line already stored is a no-op on UNIQUE (period_id, employee_id), so an
//               employee is never stored twice), employees_done = the number of stored lines, and DONE when the chunk was the last one.
//   A failure in 2 or 3 -> FAILED with a plain job_error (no amount, no SQL, no secret; the detail goes to the worker log). The period stays LOCKED so HR can
//   Cancel it (payrollPeriodService.cancel removes a period whose job is not RUNNING at once; for a RUNNING job it only sets cancel_requested and this job
//   removes it at its next step). Audit rows (same transaction) hold ids, the month and the action, never an amount.

const ENTITY = "payroll_periods";
const GENERIC_ERROR = "The calculation stopped on an unexpected error (see the payroll worker log). Cancel the run and start it again.";
const ERROR_MAX = 500;

const jobErrorOf = (error) => (error instanceof AppError ? String(error.message).slice(0, ERROR_MAX) : GENERIC_ERROR);

async function audit(conn, period, { eventType, summary, action }) {
  await auditService.record(
    {
      actorUserId: null,
      campusId: period.campusId,
      eventType,
      entityType: ENTITY,
      entityId: period.id,
      summary,
      newValues: { departmentId: period.departmentId, organizationId: period.organizationId, month: period.month, action },
    },
    conn,
  );
}

// HR asked to cancel while the job was running: the job is the one that deletes (the CANCELLED event and HR's audit row were written by the cancel).
async function removeCancelled(conn, period) {
  await payrollPeriodRepository.deleteOpenable(period.id, conn);
  await audit(conn, period, { eventType: "DELETE", summary: `Payroll run removed after cancel for ${period.month}`, action: "payroll.run.removed" });
}

async function finish(conn, period) {
  const done = await payrollRunRepository.countLinesOfPeriod(period.id, conn);
  await payrollPeriodRepository.setJobDone(period.id, done, conn);
  await audit(conn, period, { eventType: "UPDATE", summary: `Payroll calculation finished for ${period.month}`, action: "payroll.run.done" });
}

// Step 1. -> null (nothing waiting) | { period, employees } (employees empty when the step already ended the period: removed or DONE)
// | { period, error } when this period's counting / listing failed: the caller marks it FAILED, so one bad period never blocks the queue.
// (A failed statement does not abort a MySQL transaction; a deadlock rolls it back whole, and the commit of the empty remainder is harmless.)
function claim() {
  return withTransaction(async (conn) => {
    const period = await payrollPeriodRepository.claimNextForUpdate(conn);
    if (!period) return null;
    if (period.cancelRequested) {
      await removeCancelled(conn, period);
      return { period, employees: [] };
    }
    try {
      // The department's paying terms (design-hr-payroll-by-department 4.3): a person who moved in the month is in exactly one department's run.
      const scope = { departmentId: period.departmentId, month: period.month };
      if (period.jobState === "QUEUED") {
        await payrollPeriodRepository.setJobRunning(period.id, await payrollRunRepository.countEmployeesForDepartment(scope, conn), conn);
      }
      const afterEmployeeId = await payrollRunRepository.lastEmployeeIdOfPeriod(period.id, conn);
      const employees = await payrollRunRepository.listEmployeesForDepartment({ ...scope, afterEmployeeId, limit: CHUNK_SIZE }, conn);
      if (employees.length === 0) await finish(conn, period);
      return { period, employees };
    } catch (error) {
      return { period, error };
    }
  });
}

// Step 3.
function writeChunk(period, results, isLast) {
  return withTransaction(async (conn) => {
    const fresh = await payrollPeriodRepository.findPeriodByIdForUpdate(period.id, conn);
    if (!fresh || fresh.status !== "LOCKED") return; // cancelled and removed meanwhile: write nothing
    if (fresh.cancelRequested) {
      await removeCancelled(conn, fresh);
      return;
    }
    if (fresh.jobState !== "RUNNING") return; // reset meanwhile: write nothing
    for (const { line, items } of results) {
      const lineId = await payrollRunRepository.insertLine({ ...line, periodId: period.id }, conn);
      if (lineId) await payrollRunRepository.insertItems(lineId, items, conn);
    }
    if (isLast) await finish(conn, fresh);
    else await payrollPeriodRepository.setJobProgress(period.id, await payrollRunRepository.countLinesOfPeriod(period.id, conn), conn);
  });
}

async function markFailed(period, error) {
  if (!(error instanceof AppError)) logger.error("Payroll run job: chunk failed", { error, periodId: period.id });
  await withTransaction(async (conn) => {
    const changed = await payrollPeriodRepository.setJobFailed(period.id, jobErrorOf(error), conn);
    if (changed) await audit(conn, period, { eventType: "UPDATE", summary: `Payroll calculation failed for ${period.month}`, action: "payroll.run.failed" });
  });
}

// The run's one instant: the lock time (payroll_periods.started_at, UTC text 'YYYY-MM-DD HH:MM:SS'), so every chunk, and a chunk resumed after a restart,
// sees the same day results; device punches received after it are left out (design 4.3: they do not change the locked month). `now` is only a fallback.
function runInstant(period, now) {
  const ms = period.startedAt ? Date.parse(`${String(period.startedAt).replace(" ", "T")}Z`) : NaN;
  if (Number.isNaN(ms)) return { nowMs: now.getTime(), punchesReceivedBy: null };
  return { nowMs: ms, punchesReceivedBy: `${period.startedAt}.999` }; // started_at is read to the second: keep the whole second
}

export async function runNext(now = new Date()) {
  const claimed = await claim();
  if (!claimed) return { ran: false };
  const { period, employees, error } = claimed;
  if (error) {
    await markFailed(period, error);
    return { ran: true };
  }
  if (employees.length === 0) return { ran: true };
  try {
    const { nowMs, punchesReceivedBy } = runInstant(period, now);
    // organizationId: the period's, which is its department's organization (payrollPeriodRepository.insertLocked).
    const results = await payrollCalcService.calculateEmployees({
      employees,
      month: period.month,
      departmentId: period.departmentId,
      organizationId: period.organizationId,
      nowMs,
      punchesReceivedBy,
    });
    await writeChunk(period, results, employees.length < CHUNK_SIZE);
  } catch (error) {
    await markFailed(period, error);
  }
  return { ran: true };
}

// Worker start-up: a period left RUNNING by a process that died goes back to QUEUED and resumes. -> how many.
export async function requeueInterrupted() {
  return payrollPeriodRepository.requeueRunning();
}

export const payrollRunJob = { runNext, requeueInterrupted };
