import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { auditService } from "@/services/auditService";
import * as ledgerRepository from "@/features/leave-balance/repositories/leaveLedgerRepository";
import * as creditRepository from "@/features/leave-balance/repositories/leaveCreditRepository";
import * as employmentRepository from "@/features/employee/repositories/employmentRepository";
import { leaveCreditPolicyService } from "@/features/leave-balance/services/leaveCreditPolicyService";
import { planPosting } from "@/features/leave-balance/rules/accrual";
import { compareIso } from "@/features/leave-balance/rules/dates";
import { assertRangeOpenForEmployment, isMonthLockedError } from "@/features/payroll/services/payrollLockGuard";
import { leaveCreditRunSchema } from "@/features/leave-balance/validations/leave-credit-validation";

// Process credits: HR previews, then posts, the scheduled ledger rows (credits, year-end lapses, automatic carry-forwards) that
// planPosting finds due as of a date, for the employments of a scope. The ledger rows are written only through the ledger
// repository's duplicate-safe insert, so a re-run or a second HR user pressing Post at the same moment writes nothing twice.
//
// Authorization: HR.LEAVE.PROCESS with its data scope (requireScope), checked before anything is read. The employments come only
// from listEmploymentsForRun with that scope applied in SQL; nothing outside that list is ever planned or posted.
//
// Bounds (rule 16): at most RUN_LIMIT employments per run; a wider scope is refused, never cut silently.
//
// The person's gender and ESI flag are read ONLY inside planFor() below, only to build planPosting's `person` input; they are
// never returned, logged, audited, put in an error message or stored in a returned object. The preview reports the GENDER and
// ESI_EXCLUDED reasons as the neutral NOT_ELIGIBLE, so it does not reveal either. Days are integer TENTHS inside and leave as
// one-decimal text ("1.0", "-12.0"). Employees are shown by Emp No only (never the internal Emp ID).

const PROCESS = "HR.LEAVE.PROCESS";
const RUN_LIMIT = 500;
const PREVIEW_CHUNK = 10; // employments planned in parallel by the preview
const HIDDEN_REASONS = new Set(["ESI_EXCLUDED", "GENDER"]);
const NOT_ELIGIBLE = "NOT_ELIGIBLE";
const ALREADY_CREDITED = "ALREADY_CREDITED";

const TOO_MANY = "More than 500 employees match — narrow the scope (organization, department, category or one employee)";
const FUTURE = "The as-of date cannot be in the future. Choose today or an earlier date.";
const FAILED = "The leave credits of this employee could not be posted. Try again for this employee alone.";

const campusToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const formatTenths = (tenths) => (tenths / 10).toFixed(1);
// Before the policy's accrual start nothing is ever credited: the run plans nothing and says so (planPosting would only return
// empty results, with no reason).
const beforeAccrualStart = (run) => compareIso(run.asOf, run.policy.accrualStartDate) < 0;

// Authorization, input, the policy and the category rules (each read once per run, outside any transaction) and the scoped,
// bounded employment list.
async function prepareRun(actor, input) {
  if (!actor) throw errors.unauthenticated();
  const scope = await requireScope(actor, PROCESS);
  const data = leaveCreditRunSchema.parse(input ?? {});
  const today = campusToday();
  const asOf = data.asOf ?? today;
  if (compareIso(asOf, today) > 0) throw errors.validation(FUTURE, { asOf: [FUTURE] });

  const campusId = actor.activeCampusId;
  const policy = await leaveCreditPolicyService.getPolicy();
  const heads = await creditRepository.listEmploymentsForRun(campusId, {
    scope,
    user: actor,
    filters: {
      accrualStartDate: policy.accrualStartDate,
      organizationId: data.organizationId,
      departmentId: data.departmentId,
      employmentCategoryId: data.employmentCategoryId,
      employmentId: data.employmentId,
    },
    limit: RUN_LIMIT + 1,
  });
  if (heads.length > RUN_LIMIT) throw errors.validation(TOO_MANY);
  const { rules, leaveTypes } = await creditRepository.loadRules(campusId);
  return { campusId, asOf, policy, heads, rules, leaveTypes };
}

// The only place the person's flags are read. `employment` = { id, person_id, started_on, ended_on }; `conn` is the posting
// transaction (undefined in the preview). Returns planPosting's output; the flags stay inside this function.
async function planFor(employment, { rules, leaveTypes, policy, asOf }, conn) {
  const terms = await creditRepository.listTerms(employment.id, conn);
  const ledger = await ledgerRepository.listAllForEmployment(employment.id, conn);
  const flags = await creditRepository.getPersonFlags(employment.person_id, conn);
  return planPosting({
    employment: { startedOn: employment.started_on, endedOn: employment.ended_on ?? null },
    terms,
    rules,
    leaveTypes,
    policy,
    ledger,
    person: { gender: flags.gender, isEsi: flags.isEsi },
    asOf,
  });
}

// An AppError carries a message written for people; anything else (a driver error, a rule assertion) gets the generic text.
const safeMessage = (error) => (error instanceof AppError ? error.message : FAILED);

const creditedTenths = (entries) => entries.reduce((sum, e) => (e.entryKind === "CREDIT" ? sum + e.days : sum), 0);

// One employee of the preview: the rows that would be posted, and the reasons for what would not (one per leave type and
// reason; ALREADY_CREDITED only counted; GENDER / ESI_EXCLUDED shown as NOT_ELIGIBLE).
function previewItem(head, result, leaveTypes) {
  const code = (leaveTypeId) => leaveTypes.get(leaveTypeId)?.code ?? null;
  const rows = result.entries.map((e) => ({
    leaveTypeId: Number(e.leaveTypeId),
    code: code(e.leaveTypeId),
    days: formatTenths(e.days),
    entryKind: e.entryKind,
    effectiveOn: e.effectiveOn,
  }));
  const skipped = [];
  const seen = new Set();
  let alreadyCredited = 0;
  for (const s of result.skipped) {
    if (s.reason === ALREADY_CREDITED) {
      alreadyCredited += 1;
      continue;
    }
    const reason = HIDDEN_REASONS.has(s.reason) ? NOT_ELIGIBLE : s.reason;
    const key = `${s.leaveTypeId}|${reason}`;
    if (seen.has(key)) continue;
    seen.add(key);
    skipped.push({ code: code(s.leaveTypeId), reason, onDate: s.onDate ?? null });
  }
  return {
    item: { employmentId: head.employmentId, empNo: head.empNo, fullName: head.fullName, rows, skipped },
    credited: creditedTenths(result.entries),
    alreadyCredited,
  };
}

// One employment of a post, in its own transaction: lock, re-read and re-plan under the lock, write each planned row
// duplicate-safe, one audit row when anything was written. Returns the counts.
async function postOne(actor, head, run, ip) {
  return withTransaction(async (conn) => {
    const employment = await creditRepository.lockEmployment(head.employmentId, conn);
    if (!employment || Number(employment.campus_id) !== Number(run.campusId)) throw errors.notFound("Employee not found.");
    const result = await planFor(employment, run, conn);

    const counts = { rows: 0, ignored: 0, credits: 0, lapses: 0, carryForwards: 0, credited: 0, deferred: 0, deferredMonths: [] };
    // Design section 8: a row dated in a Locked / Finalised payroll month is not written; it is counted as deferred and planned again by a later
    // run. Once one row of a leave type is deferred, the later rows of that type wait too, so the ledger never gets a credit or lapse out of order.
    const lockedOn = new Map(); // effectiveOn -> the locked month, or null when open (one check per date)
    const deferredTypes = new Set();
    const deferredEntries = new Set();
    for (const entry of [...result.entries].sort((a, b) => compareIso(a.effectiveOn, b.effectiveOn))) {
      const typeKey = String(entry.leaveTypeId);
      if (!lockedOn.has(entry.effectiveOn)) {
        try {
          await assertRangeOpenForEmployment(conn, employment.id, entry.effectiveOn);
          lockedOn.set(entry.effectiveOn, null);
        } catch (error) {
          if (!isMonthLockedError(error)) throw error;
          lockedOn.set(entry.effectiveOn, error.month);
        }
      }
      const month = lockedOn.get(entry.effectiveOn);
      if (month || deferredTypes.has(typeKey)) {
        deferredTypes.add(typeKey);
        counts.deferred += 1;
        if (month && !counts.deferredMonths.includes(month)) counts.deferredMonths.push(month);
        deferredEntries.add(entry);
      }
    }

    for (const entry of result.entries) {
      if (deferredEntries.has(entry)) continue; // written in planPosting's own order, as before
      const written = await ledgerRepository.insertEntryIgnoreDuplicate(
        {
          campusId: employment.campus_id,
          employmentId: employment.id,
          leaveTypeId: entry.leaveTypeId,
          cycleStart: entry.cycleStart,
          entryKind: entry.entryKind,
          days: entry.days,
          effectiveOn: entry.effectiveOn,
          creditKey: entry.creditKey,
          note: entry.note ?? null,
          createdBy: actor.id,
        },
        conn,
      );
      if (!written) {
        counts.ignored += 1;
        continue;
      }
      counts.rows += 1;
      if (entry.entryKind === "CREDIT") {
        counts.credits += 1;
        counts.credited += entry.days;
      } else if (entry.entryKind === "LAPSE") counts.lapses += 1;
      else if (entry.entryKind === "CARRY_FORWARD") counts.carryForwards += 1;
    }

    if (counts.rows > 0) {
      await auditService.record(
        {
          actorUserId: actor.id,
          campusId: actor.activeCampusId,
          ipAddress: ip,
          entityType: "employments",
          entityId: employment.id,
          eventType: "LEAVE_CREDITS_POSTED",
          summary: `Leave credits posted as of ${run.asOf}: ${counts.rows} ledger rows, ${formatTenths(counts.credited)} days credited`,
          newValues: {
            asOf: run.asOf,
            rows: counts.rows,
            credits: counts.credits,
            lapses: counts.lapses,
            carryForwards: counts.carryForwards,
            days: formatTenths(counts.credited),
            alreadyCredited: counts.ignored,
            ...(counts.deferred > 0 ? { deferred: counts.deferred, deferredMonths: counts.deferredMonths } : {}),
          },
        },
        conn,
      );
    }
    return counts;
  });
}

export const leaveCreditService = {
  // What a post would write as of `asOf`, per employee in scope, without writing anything (no transaction, no insert, no audit).
  //   -> { asOf, employees: [{ employmentId, empNo, fullName, rows, skipped }], totals: { employees, rows, days, alreadyCredited }, failed }
  // totals.days = the days of the CREDIT rows; totals.alreadyCredited = (employee, leave type) pairs with credits already posted.
  // An as-of date before the policy's accrual start gives the same shape - every employee in scope, with no rows and no reasons
  // (nothing is planned or read for them) - plus beforeAccrualStart: true and the accrualStartDate.
  async preview(actor, input = {}) {
    const run = await prepareRun(actor, input);
    if (beforeAccrualStart(run)) {
      return {
        asOf: run.asOf,
        employees: run.heads.map((head) => ({ employmentId: head.employmentId, empNo: head.empNo, fullName: head.fullName, rows: [], skipped: [] })),
        totals: { employees: run.heads.length, rows: 0, days: formatTenths(0), alreadyCredited: 0 },
        failed: [],
        beforeAccrualStart: true,
        accrualStartDate: run.policy.accrualStartDate,
      };
    }
    const planHead = async (head) => {
      try {
        const row = await employmentRepository.getEmployment(head.employmentId);
        if (!row || Number(row.campus_id) !== Number(run.campusId)) throw errors.notFound("Employee not found.");
        const employment = { id: Number(row.id), person_id: Number(row.person_id), started_on: row.started_on, ended_on: row.ended_on ?? null };
        return previewItem(head, await planFor(employment, run), run.leaveTypes);
      } catch (error) {
        logger.error("Leave credit preview failed for one employment", { employmentId: head.employmentId, error });
        return { failed: { empNo: head.empNo, message: safeMessage(error) } };
      }
    };

    const employees = [];
    const failed = [];
    const totals = { employees: 0, rows: 0, days: 0, alreadyCredited: 0 };
    for (let i = 0; i < run.heads.length; i += PREVIEW_CHUNK) {
      const chunk = await Promise.all(run.heads.slice(i, i + PREVIEW_CHUNK).map(planHead));
      for (const outcome of chunk) {
        if (outcome.failed) {
          failed.push(outcome.failed);
          continue;
        }
        employees.push(outcome.item);
        totals.employees += 1;
        totals.rows += outcome.item.rows.length;
        totals.days += outcome.credited;
        totals.alreadyCredited += outcome.alreadyCredited;
      }
    }
    return { asOf: run.asOf, employees, totals: { ...totals, days: formatTenths(totals.days) }, failed };
  },

  // Posts the due rows, one transaction per employment (see postOne). A failing employment is rolled back, reported in `failed`
  // with a safe message, and the run goes on.
  //   -> { asOf, employees (processed without error), rows (written), days (credited, one decimal), alreadyCredited (inserts
  //        refused by the unique key), failed: [{ empNo, message }], deferred?: [{ empNo, rows, months }] (only when a row's payroll month is
  //        Locked / Finalised: those rows are not written and a later run posts them) }
  // Before the accrual start nothing is written (no transaction, no lock, no audit): every employee in scope counts as processed with
  // rows 0, plus beforeAccrualStart and accrualStartDate.
  async post(actor, input = {}) {
    const run = await prepareRun(actor, input);
    if (beforeAccrualStart(run)) {
      return {
        asOf: run.asOf,
        employees: run.heads.length,
        rows: 0,
        days: formatTenths(0),
        alreadyCredited: 0,
        failed: [],
        beforeAccrualStart: true,
        accrualStartDate: run.policy.accrualStartDate,
      };
    }
    const { ip } = await getRequestContext();
    const summary = { employees: 0, rows: 0, credited: 0, alreadyCredited: 0 };
    const failed = [];
    const deferred = []; // rows left for a later run because their payroll month is Locked / Finalised (design section 8): never a failure
    for (const head of run.heads) {
      try {
        const counts = await postOne(actor, head, run, ip);
        summary.employees += 1;
        summary.rows += counts.rows;
        summary.credited += counts.credited;
        summary.alreadyCredited += counts.ignored;
        if (counts.deferred > 0) deferred.push({ empNo: head.empNo, rows: counts.deferred, months: counts.deferredMonths });
      } catch (error) {
        logger.error("Leave credit posting failed for one employment", { employmentId: head.employmentId, error });
        failed.push({ empNo: head.empNo, message: safeMessage(error) });
      }
    }
    return {
      asOf: run.asOf,
      employees: summary.employees,
      rows: summary.rows,
      days: formatTenths(summary.credited),
      alreadyCredited: summary.alreadyCredited,
      failed,
      ...(deferred.length > 0 ? { deferred } : {}),
    };
  },
};
