import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { hasAnyScope, resolveScope, scopeAllows } from "@/lib/auth/scope";
import { withTransaction } from "@/lib/db/transaction";
import { errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as ledgerRepository from "@/features/leave-balance/repositories/leaveLedgerRepository";
import * as creditRepository from "@/features/leave-balance/repositories/leaveCreditRepository";
import * as employmentRepository from "@/features/employee/repositories/employmentRepository";
import * as leaveTypeRepository from "@/features/leave-type/repositories/leaveTypeRepository";
import { leaveCreditPolicyService } from "@/features/leave-balance/services/leaveCreditPolicyService";
import { YEAR_BASIS } from "@/features/leave-balance/constants/leave-balance-constants";
import { planPosting } from "@/features/leave-balance/rules/accrual";
import { buildSegments, cycleOn } from "@/features/leave-balance/rules/cycles";
import { addDays, compareIso } from "@/features/leave-balance/rules/dates";
import {
  adjustSchema,
  balanceListSchema,
  carryForwardSchema,
  daysToTenths,
  employmentIdSchema,
  lapseAwaitingSchema,
  openingBalanceSchema,
  openingBulkSchema,
} from "@/features/leave-balance/validations/leave-ledger-validation";
import { checkAsOn } from "@/features/leave-balance/rules/opening-rows";
import { BALANCE_MODES } from "@/features/leave-application/constants/leave-application-constants";
import { assertRangeOpenForEmployment } from "@/features/payroll/services/payrollLockGuard";

// The leave ledger (table leave_balance_entries): the only writer of its rows. Reads of balances and of one employee's ledger,
// HR's opening balances and adjustments, and HR's decision on an old balance held "awaiting HR" after a category change
// (setting S3 = HR_DECIDES): carry it forward or let it lapse.
//
// Authorization: reads need HR.LEAVE.VIEW in the record's scope (an employee may read their own record without any right);
// every write and the Awaiting HR list need HR.LEAVE.ADJUST held campus-wide. The ledger repository's reads take an
// employment id without any scope check, so every read here authorizes the employment first.
//
// Days are integer TENTHS inside; they leave this service as decimal text with one decimal ("3.5", "-2.0"). Employees are
// shown by Emp No only (never the internal Emp ID). The awaiting cycles are derived with planPosting for the REAL person:
// the credits still due in an old cycle pass the gender and ESI filters, so a neutral person would report phantom (or miss
// real) unposted credits and a wrong remainder. The person's gender and ESI flag are therefore read, but ONLY inside
// derivePlan() below, only to build planPosting's `person` input; they are never returned, logged, audited, put in an error
// message or stored in any returned object.

const VIEW = "HR.LEAVE.VIEW";
const ADJUST = "HR.LEAVE.ADJUST";
const ALL = Object.freeze({ all: true, organizationIds: [], departmentIds: [], self: false });
const ANY_DATE = "1000-01-01"; // "not ended before" bound that keeps every employment (a single-record lookup)
const BALANCE_LIST_MAX = 5000; // employments one balance list may look at (rule 16); also the ledger sums' id ceiling
const AWAITING_EMPLOYMENTS_MAX = 500;
const AWAITING_CHUNK = 10; // employments derived in parallel
const PAGE_SIZE_MAX = 100;
// A CARRY_FORWARD pair (C:out -x, C:in +x) is a transfer inside the ledger, never days credited, so it is not counted here.
const CREDITED_KINDS = new Set(["CREDIT", "OPENING", "ADJUSTMENT"]);

const campusToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const formatTenths = (tenths) => (tenths / 10).toFixed(1);
const maxIso = (a, b) => (compareIso(a, b) >= 0 ? a : b);

function pageOf({ page, pageSize } = {}, fallbackSize = 25) {
  const size = Math.min(Math.max(Math.trunc(Number(pageSize)) || fallbackSize, 1), PAGE_SIZE_MAX);
  const current = Math.max(Math.trunc(Number(page)) || 1, 1);
  return { page: current, pageSize: size, offset: (current - 1) * size };
}

function requireActor(actor) {
  if (!actor) throw errors.unauthenticated();
}

// The writes apply to anyone on the campus, so the right must be held for the whole campus (a scoped grant is refused).
async function requireCampusWide(actor) {
  requireActor(actor);
  const scope = await requireScope(actor, ADJUST);
  if (!scope.all) throw errors.forbidden();
}

// One employment of the actor's campus: { employmentId, personId, empNo, fullName, organizationId, departmentId } from its
// latest term and current assignment (the same columns the scoped list queries use), or null.
async function findHead(actor, employmentId) {
  const rows = await creditRepository.listEmploymentsForRun(actor.activeCampusId, {
    scope: ALL,
    user: actor,
    filters: { accrualStartDate: ANY_DATE, employmentId },
    limit: 1,
  });
  return rows[0] ?? null;
}

const isOwn = (actor, head) => actor.personId != null && head != null && Number(actor.personId) === Number(head.personId);

// Read access to one employment's balances and ledger: the employee themselves, or HR.LEAVE.VIEW covering the record.
// A user holding VIEW nowhere (and not linked to a person) is refused before anything is read.
async function authorizeRead(actor, employmentId) {
  requireActor(actor);
  const scope = resolveScope(actor, VIEW);
  if (!hasAnyScope(scope) && actor.personId == null) await requireScope(actor, VIEW); // throws FORBIDDEN, audited
  const head = await findHead(actor, employmentId);
  if (head && isOwn(actor, head)) return head;
  if (!hasAnyScope(scope)) await requireScope(actor, VIEW);
  if (!head) throw errors.notFound("Employee not found.");
  if (!scopeAllows(scope, { organizationId: head.organizationId, departmentId: head.departmentId }, actor)) throw errors.forbidden();
  return head;
}

// The start of the cycle (for the type's year basis) that contains max(effectiveOn, accrual start), or null when no cycle of
// the employment contains that date (before it started, after it ended).
function cycleStartFor({ employment, terms, policy, type, effectiveOn }) {
  const segments = buildSegments({ startedOn: employment.started_on, endedOn: employment.ended_on, terms, categoryChangeYear: policy.categoryChangeYear });
  const date = maxIso(effectiveOn, policy.accrualStartDate);
  const cycle = cycleOn(segments, date, { basis: type.yearBasis ?? YEAR_BASIS.COMMON_DATE, commonYearEnd: policy.commonYearEnd });
  return cycle?.start ?? null;
}

async function lockedEmployment(actor, employmentId, conn) {
  const employment = await creditRepository.lockEmployment(employmentId, conn);
  if (!employment || Number(employment.campus_id) !== Number(actor.activeCampusId)) throw errors.notFound("Employee not found.");
  return employment;
}

function requireLeaveType(leaveTypes, leaveTypeId) {
  const type = leaveTypes.get(leaveTypeId);
  if (!type) throw errors.validation("Choose a leave type of this campus.", { leaveTypeId: ["Choose a leave type of this campus."] });
  return type;
}

// The only place the person's flags are read. Returns planPosting's output; the flags stay inside this function.
async function derivePlan({ employment, terms, rules, leaveTypes, policy, ledger, asOf }, conn) {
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

// Under the employment lock: the old cycle (leaveTypeId, cycleStart) must still be awaiting HR, and every credit due in it
// must already be posted (else the remainder would not match the ledger and a later posting would strand a credit in a
// closed cycle). Returns what a decision needs.
async function awaitingUnderLock(actor, employmentId, { leaveTypeId, cycleStart }, policy, conn) {
  const employment = await lockedEmployment(actor, employmentId, conn);
  const terms = await creditRepository.listTerms(employmentId, conn);
  const { rules, leaveTypes } = await creditRepository.loadRules(employment.campus_id, conn);
  const ledger = await ledgerRepository.listAllForEmployment(employmentId, conn);
  const type = requireLeaveType(leaveTypes, leaveTypeId);
  const result = await derivePlan({ employment, terms, rules, leaveTypes, policy, ledger, asOf: campusToday() }, conn);
  const item = result.awaiting.find((a) => Number(a.leaveTypeId) === leaveTypeId && a.cycleStart === cycleStart);
  if (!item) throw errors.conflict("Nothing is waiting for HR for this leave type. It may already have been decided; reload the list.");
  const pending = result.entries.filter((e) => Number(e.leaveTypeId) === leaveTypeId);
  if (pending.some((e) => e.cycleStart === cycleStart)) {
    throw errors.conflict("Leave credits of this leave year are still to be posted. Run Process credits for this employee first.");
  }
  return { employment, terms, rules, type, ledger, pending, item };
}

// The rule of the category on the term active on `date` (the first term's before any term starts), as planPosting reads it.
function ruleOn(terms, rules, leaveTypeId, date) {
  const sorted = [...terms].sort((a, b) => compareIso(a.startOn, b.startOn));
  let category = sorted[0]?.categoryId ?? null;
  for (const term of sorted) {
    if (compareIso(term.startOn, date) > 0) break;
    category = term.categoryId;
  }
  if (category === null || category === undefined) return null;
  return rules.get(category)?.get(leaveTypeId) ?? null;
}

const sumUpTo = (rows, date) => rows.reduce((sum, r) => (compareIso(r.effectiveOn, date) <= 0 ? sum + r.days : sum), 0);

const lapseRow = (base, item, tenths, note) => ({
  ...base,
  cycleStart: item.cycleStart,
  entryKind: "LAPSE",
  days: -tenths,
  effectiveOn: item.cycleEnd,
  creditKey: `L:${item.cycleStart}`,
  note,
});

const decidedElsewhere = () => errors.conflict("Someone else has already decided this old balance. Reload the list.");

async function audit(actor, conn, ip, entry) {
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "leave_balance_entries", ...entry }, conn);
}

// OPENING and ADJUSTMENT rows: one transaction, the employment locked, one row, one audit event.
async function writeManual(actor, employmentId, data, kind) {
  const tenths = daysToTenths(data.days);
  const policy = await leaveCreditPolicyService.getPolicy();
  const { ip } = await getRequestContext();
  try {
    await withTransaction(async (conn) => {
      const employment = await lockedEmployment(actor, employmentId, conn);
      await assertRangeOpenForEmployment(conn, employmentId, data.effectiveOn); // the row's date must be in an open payroll month
      const terms = await creditRepository.listTerms(employmentId, conn);
      const { leaveTypes } = await creditRepository.loadRules(employment.campus_id, conn);
      const type = requireLeaveType(leaveTypes, data.leaveTypeId);
      if (kind === "OPENING") {
        const ledger = await ledgerRepository.listAllForEmployment(employmentId, conn);
        if (ledger.some((r) => r.entryKind === "OPENING" && Number(r.leaveTypeId) === data.leaveTypeId)) throw duplicateOpening();
      }
      const cycleStart = cycleStartFor({ employment, terms, policy, type, effectiveOn: data.effectiveOn });
      const entryId = await ledgerRepository.insertEntry(
        {
          campusId: employment.campus_id,
          employmentId,
          leaveTypeId: data.leaveTypeId,
          cycleStart,
          entryKind: kind,
          days: tenths,
          effectiveOn: data.effectiveOn,
          creditKey: kind === "OPENING" ? "OPENING" : null,
          note: data.note,
          createdBy: actor.id,
        },
        conn,
      );
      await audit(actor, conn, ip, {
        entityId: entryId,
        eventType: "LEAVE_BALANCE_ADJUSTED",
        summary: `Leave ${kind === "OPENING" ? "opening balance" : "adjustment"} of ${formatTenths(tenths)} days recorded`,
        newValues: { employmentId, leaveTypeId: data.leaveTypeId, kind, days: formatTenths(tenths), effectiveOn: data.effectiveOn, cycleStart, notePresent: true },
      });
    });
  } catch (error) {
    if (kind === "OPENING" && isDuplicateEntryError(error)) throw duplicateOpening();
    throw error;
  }
}

function duplicateOpening() {
  const message = "An opening balance for this leave type is already recorded for this employee. Use an adjustment to correct it.";
  return errors.validation(message, { leaveTypeId: [message] });
}

function ledgerItem(row, leaveTypes) {
  return {
    id: row.id,
    leaveTypeId: row.leaveTypeId,
    code: leaveTypes.get(row.leaveTypeId)?.code ?? null,
    entryKind: row.entryKind,
    days: formatTenths(row.days),
    effectiveOn: row.effectiveOn,
    cycleStart: row.cycleStart,
    note: row.note,
    createdAt: row.createdAt,
  };
}

export const leaveLedgerService = {
  // One page of the employees in the actor's scope with their balance per leave type (only the types that have ledger rows).
  // The scope and the filters are applied in SQL; the free-text search (Emp No or name) runs on that bounded, scoped list.
  async listBalances(actor, query = {}) {
    requireActor(actor);
    const scope = await requireScope(actor, VIEW);
    const filters = balanceListSchema.parse({ organizationId: query.organizationId, departmentId: query.departmentId, categoryId: query.categoryId, search: query.search });
    const { page, pageSize, offset } = pageOf(query);
    const policy = await leaveCreditPolicyService.getPolicy();
    const rows = await creditRepository.listEmploymentsForRun(actor.activeCampusId, {
      scope,
      user: actor,
      filters: {
        accrualStartDate: policy.accrualStartDate,
        organizationId: filters.organizationId,
        departmentId: filters.departmentId,
        employmentCategoryId: filters.categoryId,
      },
      limit: BALANCE_LIST_MAX,
    });
    const search = filters.search.toLowerCase();
    const matching = search ? rows.filter((r) => String(r.empNo).startsWith(search) || String(r.fullName ?? "").toLowerCase().includes(search)) : rows;
    const pageRows = matching.slice(offset, offset + pageSize);
    const [sums, { leaveTypes }] = await Promise.all([
      ledgerRepository.sumsByType(pageRows.map((r) => r.employmentId)),
      creditRepository.loadRules(actor.activeCampusId),
    ]);
    const items = pageRows.map((r) => ({
      employmentId: r.employmentId,
      empNo: r.empNo,
      fullName: r.fullName,
      balances: [...leaveTypes]
        .filter(([leaveTypeId]) => sums.has(`${r.employmentId}:${leaveTypeId}`))
        .map(([leaveTypeId, type]) => ({ leaveTypeId, code: type.code, balance: formatTenths(sums.get(`${r.employmentId}:${leaveTypeId}`)) })),
    }));
    return { items, total: matching.length, page, pageSize };
  },

  // One employee: the leave types their CURRENT category allows (active types with an entitlement row) with how each is
  // credited and the credited / used / balance figures, plus one page of the ledger (newest first).
  //   credited = sum of the positive rows of kinds CREDIT, OPENING and ADJUSTMENT (a CARRY_FORWARD row is a transfer, never credited)
  //   used     = -(sum of DEBIT rows + sum of REVERSAL rows), never below 0 (0 until leave requests exist)
  //   balance  = sum of all rows
  async getEmployee(actor, employmentId, query = {}) {
    const id = employmentIdSchema.parse(employmentId);
    const head = await authorizeRead(actor, id);
    const { page, pageSize, offset } = pageOf(query, 50);
    const leaveTypeId = query.leaveTypeId == null || query.leaveTypeId === "" ? null : employmentIdSchema.parse(query.leaveTypeId);
    const [terms, { rules, leaveTypes }, activeTypes, rows, items, total] = await Promise.all([
      creditRepository.listTerms(id),
      creditRepository.loadRules(actor.activeCampusId),
      leaveTypeRepository.listActive(actor.activeCampusId),
      ledgerRepository.listAllForEmployment(id),
      ledgerRepository.listForEmployment(id, { leaveTypeId, limit: pageSize, offset }),
      ledgerRepository.countForEmployment(id, { leaveTypeId }),
    ]);
    const categoryId = terms.length ? terms[terms.length - 1].categoryId : null;
    const categoryRules = categoryId == null ? null : rules.get(categoryId);

    const totals = new Map();
    for (const r of rows) {
      const t = totals.get(r.leaveTypeId) ?? { credited: 0, debited: 0, balance: 0 };
      if (r.days > 0 && CREDITED_KINDS.has(r.entryKind)) t.credited += r.days;
      if (r.entryKind === "DEBIT" || r.entryKind === "REVERSAL") t.debited += r.days;
      t.balance += r.days;
      totals.set(r.leaveTypeId, t);
    }

    const allowed = activeTypes
      .map((t) => ({ id: Number(t.id), name: t.name, code: t.code }))
      .filter((t) => leaveTypes.get(t.id)?.isActive && categoryRules?.has(t.id))
      .map((t) => {
        const rule = categoryRules.get(t.id);
        const sum = totals.get(t.id) ?? { credited: 0, debited: 0, balance: 0 };
        return {
          leaveTypeId: t.id,
          code: t.code,
          name: t.name,
          creditMode: rule.creditMode,
          daysPerYear: String(rule.daysPerYear),
          credited: formatTenths(sum.credited),
          used: formatTenths(Math.max(0, -sum.debited)),
          balance: formatTenths(sum.balance),
        };
      });

    return {
      header: {
        employmentId: head.employmentId,
        empNo: head.empNo,
        fullName: head.fullName,
        organizationId: head.organizationId,
        departmentId: head.departmentId,
        categoryId,
      },
      allowed,
      ledger: { items: items.map((r) => ledgerItem(r, leaveTypes)), total, page, pageSize },
    };
  },

  // HR's opening balance of one leave type (the balance carried in from before the accrual start). Positive, one per
  // employment and type (credit_key "OPENING" under the unique key), with a reason.
  async openingBalance(actor, employmentId, input) {
    await requireCampusWide(actor);
    const id = employmentIdSchema.parse(employmentId);
    const data = openingBalanceSchema.parse(input);
    await writeManual(actor, id, data, "OPENING");
  },

  // Several opening balances of one employee in ONE transaction (the bulk screen and the Excel import): a leave type that already has an opening
  // balance is skipped ("ALREADY_RECORDED", also when two people save at the same moment), the others are written as OPENING rows with the same audit
  // row as openingBalance(). The date of the balance must be before the accrual start date. Returns { saved, skipped: [{ leaveTypeId, reason }] }.
  async openingBalances(actor, employmentId, input) {
    await requireCampusWide(actor);
    const id = employmentIdSchema.parse(employmentId);
    const data = openingBulkSchema.parse(input);
    const policy = await leaveCreditPolicyService.getPolicy();
    const dateMessage = checkAsOn(data.asOn, policy.accrualStartDate);
    if (dateMessage) throw errors.validation(dateMessage, { asOn: [dateMessage] });
    const { ip } = await getRequestContext();
    return withTransaction(async (conn) => {
      const employment = await lockedEmployment(actor, id, conn);
      await assertRangeOpenForEmployment(conn, id, data.asOn); // a locked month refuses the whole employee (the bulk screen defers it)
      const terms = await creditRepository.listTerms(id, conn);
      const { leaveTypes } = await creditRepository.loadRules(employment.campus_id, conn);
      const existing = await ledgerRepository.listOpeningKeys([id], conn);
      let saved = 0;
      const skipped = [];
      for (const entry of data.entries) {
        const type = requireLeaveType(leaveTypes, entry.leaveTypeId);
        if (existing.has(`${id}:${entry.leaveTypeId}`)) {
          skipped.push({ leaveTypeId: entry.leaveTypeId, reason: "ALREADY_RECORDED" });
          continue;
        }
        const tenths = daysToTenths(entry.days);
        const cycleStart = cycleStartFor({ employment, terms, policy, type, effectiveOn: data.asOn });
        let entryId;
        try {
          entryId = await ledgerRepository.insertEntry(
            { campusId: employment.campus_id, employmentId: id, leaveTypeId: entry.leaveTypeId, cycleStart, entryKind: "OPENING", days: tenths, effectiveOn: data.asOn, creditKey: "OPENING", note: data.note, createdBy: actor.id },
            conn,
          );
        } catch (error) {
          if (isDuplicateEntryError(error)) {
            skipped.push({ leaveTypeId: entry.leaveTypeId, reason: "ALREADY_RECORDED" });
            continue;
          }
          throw error;
        }
        saved += 1;
        await audit(actor, conn, ip, {
          entityId: entryId,
          eventType: "LEAVE_BALANCE_ADJUSTED",
          summary: `Leave opening balance of ${formatTenths(tenths)} days recorded`,
          newValues: { employmentId: id, leaveTypeId: entry.leaveTypeId, kind: "OPENING", days: formatTenths(tenths), effectiveOn: data.asOn, cycleStart, notePresent: true },
        });
      }
      return { saved, skipped };
    });
  },

  // The days of an APPROVED leave application, one DEBIT row per leave type, inside the caller's transaction (the approved action: HR's final approval is
  // the authorization, so no right is checked here). The employment is locked and the balance is checked AGAIN: a type that keeps a balance (credited monthly,
  // on completion or yearly, or any type that already has ledger rows) must still cover the days, else the approval's action fails and the application stays
  // pending. entries: [{ leaveTypeId, tenths (positive), effectiveOn }]. Idempotency is the caller's (the application is locked and its status is checked).
  async postDebits(conn, actor, { employmentId, applicationId, applicationLabel, entries }) {
    requireActor(actor);
    const policy = await leaveCreditPolicyService.getPolicy();
    const { ip } = await getRequestContext();
    const employment = await lockedEmployment(actor, employmentId, conn);
    const terms = await creditRepository.listTerms(employmentId, conn);
    const { rules, leaveTypes } = await creditRepository.loadRules(employment.campus_id, conn);
    const sums = await ledgerRepository.sumsByType([employmentId], conn);
    const categoryRules = terms.length ? rules.get(terms[terms.length - 1].categoryId) : null;
    for (const entry of entries) {
      const type = requireLeaveType(leaveTypes, entry.leaveTypeId);
      const balance = sums.get(`${employmentId}:${entry.leaveTypeId}`);
      const rule = categoryRules?.get(entry.leaveTypeId);
      const checked = rule ? BALANCE_MODES.has(rule.creditMode) || (rule.creditMode === "NONE" && balance !== undefined) : balance !== undefined;
      if (checked && (balance ?? 0) < entry.tenths) throw errors.conflict("The balance no longer covers this leave.");
      const cycleStart = cycleStartFor({ employment, terms, policy, type, effectiveOn: entry.effectiveOn });
      const entryId = await ledgerRepository.insertEntry(
        { campusId: employment.campus_id, employmentId, leaveTypeId: entry.leaveTypeId, cycleStart, entryKind: "DEBIT", days: -entry.tenths, effectiveOn: entry.effectiveOn, creditKey: null, note: `Leave ${applicationLabel}`, createdBy: actor.id, leaveApplicationId: applicationId },
        conn,
      );
      await audit(actor, conn, ip, {
        entityId: entryId,
        eventType: "LEAVE_BALANCE_ADJUSTED",
        summary: `Leave debit of ${formatTenths(entry.tenths)} days recorded`,
        newValues: { employmentId, leaveTypeId: entry.leaveTypeId, kind: "DEBIT", days: formatTenths(-entry.tenths), effectiveOn: entry.effectiveOn, applicationId },
      });
    }
  },

  // Gives back the days of a cancelled approved leave: one REVERSAL row for every DEBIT row of the application not yet reversed (a second call reverses nothing).
  // A reversal into a leave year that has already lapsed restores the days and lapses them again in the same step (the days are not given back, A15).
  // Returns how many rows were reversed. Inside the caller's transaction; the caller has authorized the cancel.
  async reverseDebits(conn, actor, { employmentId, applicationId }) {
    requireActor(actor);
    const { ip } = await getRequestContext();
    const employment = await lockedEmployment(actor, employmentId, conn);
    const rows = await ledgerRepository.listForApplication(applicationId, conn);
    const reversed = new Set(rows.filter((r) => r.entryKind === "REVERSAL").map((r) => r.reversesEntryId));
    const all = await ledgerRepository.listAllForEmployment(employmentId, conn);
    let count = 0;
    for (const debit of rows.filter((r) => r.entryKind === "DEBIT" && !reversed.has(r.id))) {
      const tenths = -debit.days;
      const reversalId = await ledgerRepository.insertEntry(
        { campusId: employment.campus_id, employmentId, leaveTypeId: debit.leaveTypeId, cycleStart: debit.cycleStart, entryKind: "REVERSAL", days: tenths, effectiveOn: campusToday(), creditKey: null, note: "Leave cancelled", reversesEntryId: debit.id, createdBy: actor.id, leaveApplicationId: applicationId },
        conn,
      );
      const lapsed = debit.cycleStart != null && all.some((r) => r.entryKind === "LAPSE" && r.leaveTypeId === debit.leaveTypeId && r.cycleStart === debit.cycleStart);
      if (lapsed) {
        await ledgerRepository.insertEntry(
          { campusId: employment.campus_id, employmentId, leaveTypeId: debit.leaveTypeId, cycleStart: debit.cycleStart, entryKind: "LAPSE", days: -tenths, effectiveOn: campusToday(), creditKey: `LR:${debit.id}`, note: "Lapsed with its leave year (leave cancelled after the year ended)", createdBy: actor.id },
          conn,
        );
      }
      await audit(actor, conn, ip, {
        entityId: reversalId,
        eventType: "LEAVE_BALANCE_ADJUSTED",
        summary: `Leave debit of ${formatTenths(tenths)} days reversed`,
        newValues: { employmentId, leaveTypeId: debit.leaveTypeId, kind: "REVERSAL", days: formatTenths(tenths), applicationId, lapsedAgain: lapsed },
      });
      count += 1;
    }
    return count;
  },

  // A signed correction (non-zero, |days| <= 999.9) with a reason. Never creates a lapse by itself: a negative row only
  // lowers what is left in its cycle.
  async adjust(actor, employmentId, input) {
    await requireCampusWide(actor);
    const id = employmentIdSchema.parse(employmentId);
    const data = adjustSchema.parse(input);
    await writeManual(actor, id, data, "ADJUSTMENT");
  },

  // The old balances held "awaiting HR" after a category change, derived (nothing is stored for them) over the employments
  // whose category changed, newest employments first, at most 500 of them; `truncated` is true when more exist (then the
  // oldest ones are not looked at). One page.
  async listAwaiting(actor, query = {}) {
    await requireCampusWide(actor);
    const { page, pageSize, offset } = pageOf(query);
    const policy = await leaveCreditPolicyService.getPolicy();
    const asOf = campusToday();
    const campusId = actor.activeCampusId;
    const [ids, { rules, leaveTypes }] = await Promise.all([
      creditRepository.listCategoryChangeEmployments(campusId, { scope: ALL, user: actor, limit: AWAITING_EMPLOYMENTS_MAX + 1 }),
      creditRepository.loadRules(campusId),
    ]);

    const derive = async (employmentId) => {
      const employment = await employmentRepository.getEmployment(employmentId);
      if (!employment || Number(employment.campus_id) !== Number(campusId)) return [];
      const [terms, ledger] = await Promise.all([creditRepository.listTerms(employmentId), ledgerRepository.listAllForEmployment(employmentId)]);
      const result = await derivePlan(
        { employment: { person_id: employment.person_id, started_on: employment.started_on, ended_on: employment.ended_on ?? null }, terms, rules, leaveTypes, policy, ledger, asOf },
      );
      if (!result.awaiting.length) return [];
      const head = await findHead(actor, employmentId);
      if (!head) return [];
      return result.awaiting.map((a) => ({
        employmentId,
        empNo: head.empNo,
        fullName: head.fullName,
        leaveTypeId: Number(a.leaveTypeId),
        code: leaveTypes.get(a.leaveTypeId)?.code ?? null,
        cycleStart: a.cycleStart,
        cycleEnd: a.cycleEnd,
        remaining: formatTenths(a.remainingTenths),
        creditsPending: result.entries.some((e) => e.leaveTypeId === a.leaveTypeId && e.cycleStart === a.cycleStart),
      }));
    };

    const truncated = ids.length > AWAITING_EMPLOYMENTS_MAX;
    const considered = ids.slice(0, AWAITING_EMPLOYMENTS_MAX);
    const all = [];
    for (let i = 0; i < considered.length; i += AWAITING_CHUNK) {
      const chunk = await Promise.all(considered.slice(i, i + AWAITING_CHUNK).map(derive));
      for (const list of chunk) all.push(...list);
    }
    all.sort((a, b) => a.empNo - b.empNo || String(a.code).localeCompare(String(b.code)) || compareIso(a.cycleStart, b.cycleStart));
    return { items: all.slice(offset, offset + pageSize), total: all.length, page, pageSize, truncated };
  },

  // HR carries `days` of an awaiting old balance into the new cycle: the C:out / C:in pair exactly as CARRY_ALL writes it
  // (cut to the new category's max_balance headroom), then the rest of that old cycle lapses (L:<cycleStart>), all in one
  // transaction under the employment lock. Returns what was carried and lapsed (decimal text) and whether the cap cut it.
  async carryForward(actor, employmentId, input) {
    await requireCampusWide(actor);
    const id = employmentIdSchema.parse(employmentId);
    const data = carryForwardSchema.parse(input);
    const requested = daysToTenths(data.days);
    const policy = await leaveCreditPolicyService.getPolicy();
    const { ip } = await getRequestContext();
    try {
      return await withTransaction(async (conn) => {
        const { employment, terms, rules, ledger, pending, item, type } = await awaitingUnderLock(actor, id, data, policy, conn);
        const remaining = item.remainingTenths;
        if (requested > remaining) {
          const message = `At most ${formatTenths(remaining)} days are waiting; enter that or less.`;
          throw errors.validation(message, { days: [message] });
        }

        // The new cycle and the cap headroom, exactly as CARRY_ALL computes them in rules/accrual.js: the cycle containing the
        // day after the old one ends, and headroom = cap - (balance as of that day, before the pair, without the remainder).
        // The balance counts the ledger and the credits that are due but not yet posted (never in the old cycle: refused above),
        // so the result does not depend on when HR last ran Process credits.
        const segments = buildSegments({ startedOn: employment.started_on, endedOn: employment.ended_on, terms, categoryChangeYear: policy.categoryChangeYear });
        const nextDay = addDays(item.cycleEnd, 1);
        const next = cycleOn(segments, nextDay, { basis: type.yearBasis ?? YEAR_BASIS.COMMON_DATE, commonYearEnd: policy.commonYearEnd });
        if (!next) throw errors.conflict("There is no new leave year to carry this balance into. Lapse it instead.");
        const newRule = ruleOn(terms, rules, data.leaveTypeId, nextDay);
        let carry = requested;
        let capped = false;
        if (newRule && newRule.maxBalance !== null && newRule.maxBalance !== undefined) {
          const cap = Math.round(Number(newRule.maxBalance) * 10);
          const balance = sumUpTo(ledger.filter((r) => Number(r.leaveTypeId) === data.leaveTypeId), nextDay) + sumUpTo(pending, nextDay);
          const room = Math.max(0, cap - (balance - remaining));
          if (carry > room) {
            carry = room;
            capped = true;
          }
        }
        const lapsed = remaining - carry;

        const base = { campusId: employment.campus_id, employmentId: id, leaveTypeId: data.leaveTypeId, createdBy: actor.id };
        if (carry > 0) {
          await ledgerRepository.insertEntry(
            { ...base, cycleStart: item.cycleStart, entryKind: "CARRY_FORWARD", days: -carry, effectiveOn: item.cycleEnd, creditKey: `C:out:${item.cycleStart}`, note: data.note },
            conn,
          );
          await ledgerRepository.insertEntry(
            { ...base, cycleStart: next.start, entryKind: "CARRY_FORWARD", days: carry, effectiveOn: nextDay, creditKey: `C:in:${item.cycleStart}`, note: data.note },
            conn,
          );
        }
        if (lapsed > 0) await ledgerRepository.insertEntry(lapseRow(base, item, lapsed, data.note), conn);

        await audit(actor, conn, ip, {
          entityId: null,
          eventType: "LEAVE_CARRIED_FORWARD",
          summary: `Old leave balance decided: ${formatTenths(carry)} days carried forward, ${formatTenths(lapsed)} days lapsed`,
          newValues: {
            employmentId: id,
            leaveTypeId: data.leaveTypeId,
            cycleStart: item.cycleStart,
            requested: formatTenths(requested),
            carried: formatTenths(carry),
            lapsed: formatTenths(lapsed),
            capped,
            notePresent: true,
          },
        });
        return { carried: formatTenths(carry), lapsed: formatTenths(lapsed), capped };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw decidedElsewhere();
      throw error;
    }
  },

  // HR lets the whole awaiting old balance of one cycle lapse (L:<cycleStart>), under the employment lock.
  async lapseAwaiting(actor, employmentId, input) {
    await requireCampusWide(actor);
    const id = employmentIdSchema.parse(employmentId);
    const data = lapseAwaitingSchema.parse(input);
    const policy = await leaveCreditPolicyService.getPolicy();
    const { ip } = await getRequestContext();
    try {
      return await withTransaction(async (conn) => {
        const { employment, item } = await awaitingUnderLock(actor, id, data, policy, conn);
        const remaining = item.remainingTenths;
        const base = { campusId: employment.campus_id, employmentId: id, leaveTypeId: data.leaveTypeId, createdBy: actor.id };
        const entryId = await ledgerRepository.insertEntry(lapseRow(base, item, remaining, data.note), conn);
        await audit(actor, conn, ip, {
          entityId: entryId,
          eventType: "LEAVE_LAPSED",
          summary: `Old leave balance of ${formatTenths(remaining)} days lapsed`,
          newValues: { employmentId: id, leaveTypeId: data.leaveTypeId, cycleStart: item.cycleStart, lapsed: formatTenths(remaining), notePresent: true },
        });
        return { lapsed: formatTenths(remaining) };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw decidedElsewhere();
      throw error;
    }
  },
};
