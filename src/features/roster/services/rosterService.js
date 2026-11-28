import "server-only";
import { randomUUID } from "node:crypto";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as rosterRepository from "@/features/roster/repositories/rosterRepository";
import { requireRosterRight } from "@/features/roster/services/rosterAccess";
import { assertRosterMonthOpen } from "@/features/payroll/services/payrollLockGuard";
import { getLockSettings } from "@/features/roster/services/rosterSettings";
import { monthEnd, monthOf, previousMonthStart } from "@/features/roster/rules/calendar";
import { isLocked } from "@/features/roster/rules/lock";
import { planCopy } from "@/features/roster/rules/copy";
import { COPY_MAX_CELLS, CONFLICT_MESSAGE, ENTRY_SOURCE, HISTORY_KIND, LOCKED_MESSAGE, PERIOD_STATUS } from "@/features/roster/constants/roster-constants";
import { copySchema, publishSchema, saveSchema } from "@/features/roster/validations/roster-validation";

// The only writer of roster_periods, roster_entries and roster_entry_history. Authorization is per department:
// HR.ROSTER.EDIT to plan (save, copy), HR.ROSTER.PUBLISH to publish (the department head's role; the incharge cannot). The
// attendance lock is computed from the HR policy settings at the moment of the write; a locked month refuses every write.
// A save is optimistic: it carries each touched month's token (the period's change time) and a stale token is a conflict.
// A DRAFT period changes in place and writes no history; once PUBLISHED, every change writes roster_entry_history rows
// (ADDED / CHANGED / CLEARED, old -> new) and the "as published" baseline is written at publish. One call = one transaction
// with its audit row inside it. Audit rows carry counts and ids only.

const EDIT = "HR.ROSTER.EDIT";
const PUBLISH = "HR.ROSTER.PUBLISH";
const ENTITY = "roster_periods";

const lockedError = () => errors.forbidden(LOCKED_MESSAGE);
const staleError = () => errors.conflict(CONFLICT_MESSAGE);
const cellKey = (employmentId, date) => `${employmentId}|${date}`;

async function audit(actor, conn, ip, entry) {
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: ENTITY, ...entry }, conn);
}

// Lock one month's period (creating it when missing) and refuse it when the month is locked. Returns { id, status, token, entryCount }.
async function openPeriod(actor, conn, department, month, settings, now) {
  if (isLocked(month, now, settings)) throw lockedError();
  await rosterRepository.ensurePeriod({ campusId: actor.activeCampusId, departmentId: department.id, monthIso: month, userId: actor.id }, conn);
  return rosterRepository.getPeriodForUpdate(department.id, month, conn);
}

// The stale-save check of one month's token. A null token means "the page saw no roster for this month": valid only while the
// period is still an empty draft.
function checkToken(period, expected) {
  if (expected === null || expected === undefined) {
    if (period.entryCount !== 0 || period.status !== PERIOD_STATUS.DRAFT) throw staleError();
    return;
  }
  if (period.token !== expected) throw staleError();
}

// The span of the employee in this department that covers `date`, or undefined.
const windowOn = (windowsBy, employmentId, date) => (windowsBy.get(employmentId) ?? []).find((w) => w.from <= date && date <= w.to);

function indexWindows(windows) {
  const by = new Map();
  for (const w of windows) by.set(w.employmentId, [...(by.get(w.employmentId) ?? []), w]);
  return by;
}

// Writes validated changes [{ employmentId, date, shiftId | null, employeeId?, organizationId?, source }] into the periods
// (Map month -> { id, status }). Unchanged cells are skipped. History rows only for PUBLISHED periods. Returns the counts and the
// months that really changed.
async function applyChanges(conn, actor, department, periods, changes, batchId) {
  const existing = await rosterRepository.getEntriesForCells(
    department.id,
    changes.map((c) => ({ employmentId: c.employmentId, date: c.date, slotNo: 1 })),
    conn,
  );
  const oldBy = new Map(existing.filter((e) => e.slotNo === 1).map((e) => [cellKey(e.employmentId, e.date), e.shiftId]));
  const upserts = [];
  const deletes = [];
  const history = [];
  const changedMonths = new Set();

  for (const change of changes) {
    const before = oldBy.get(cellKey(change.employmentId, change.date)) ?? null;
    const after = change.shiftId ?? null;
    if (before === after) continue;
    const month = monthOf(change.date);
    const period = periods.get(month);
    changedMonths.add(month);
    if (after === null) deletes.push({ employmentId: change.employmentId, date: change.date, slotNo: 1 });
    else {
      upserts.push({
        campusId: actor.activeCampusId,
        periodId: period.id,
        employmentId: change.employmentId,
        employeeId: change.employeeId,
        departmentId: department.id,
        organizationId: change.organizationId,
        date: change.date,
        slotNo: 1,
        shiftId: after,
        source: change.source,
      });
    }
    if (period.status === PERIOD_STATUS.PUBLISHED) {
      history.push({
        campusId: actor.activeCampusId,
        employmentId: change.employmentId,
        date: change.date,
        slotNo: 1,
        departmentId: department.id,
        periodId: period.id,
        kind: before === null ? HISTORY_KIND.ADDED : after === null ? HISTORY_KIND.CLEARED : HISTORY_KIND.CHANGED,
        oldShiftId: before,
        newShiftId: after,
      });
    }
  }

  if (deletes.length > 0) await rosterRepository.deleteEntries(department.id, deletes, conn);
  if (upserts.length > 0) await rosterRepository.upsertEntries(upserts, actor.id, conn);
  if (history.length > 0) await rosterRepository.insertHistory(history, batchId, actor.id, conn);
  return { saved: upserts.length, cleared: deletes.length, changedMonths: [...changedMonths].sort() };
}

// Refreshes the count and token of the months that changed; returns [{ month, token }] for every month in `months`.
async function refreshTokens(conn, actor, periods, months, changedMonths) {
  const out = [];
  for (const month of months) {
    const period = periods.get(month);
    if (changedMonths.includes(month)) out.push({ month, token: (await rosterRepository.refreshPeriod(period.id, actor.id, conn)).token });
    else out.push({ month, token: period.token });
  }
  return out;
}

export const rosterService = {
  // Saves cells (a duty code, or null to clear) of one department. Returns the counts and the new token of every touched month.
  async save(actor, input, { now = new Date() } = {}) {
    const data = saveSchema.parse(input);
    const department = await requireRosterRight(actor, EDIT, data.departmentId);
    const settings = await getLockSettings();
    const { ip } = await getRequestContext();
    const months = [...new Set(data.changes.map((c) => monthOf(c.date)))].sort();
    for (const month of months) if (!(month in data.tokens)) throw errors.validation("Reload the page and try again.");

    return withTransaction(async (conn) => {
      // Every touched month must be an open payroll month for the department (checked before the first write).
      for (const month of months) await assertRosterMonthOpen(conn, department.id, month);
      const periods = new Map();
      for (const month of months) {
        const period = await openPeriod(actor, conn, department, month, settings, now); // refuses a locked month: nothing is written
        checkToken(period, data.tokens[month]);
        periods.set(month, period);
      }

      const dates = data.changes.map((c) => c.date).sort();
      const employmentIds = [...new Set(data.changes.map((c) => c.employmentId))];
      const [approved, windows] = await Promise.all([
        rosterRepository.listApprovedShifts(department.id),
        rosterRepository.listAssignmentWindows(department.id, employmentIds, dates[0], dates[dates.length - 1], conn),
      ]);
      const allowed = new Set(approved.map((s) => s.id));
      const windowsBy = indexWindows(windows);

      const changes = data.changes.map((change) => {
        if (change.shiftId === null) return { ...change, source: ENTRY_SOURCE.MANUAL }; // a clear needs no assignment check
        if (!allowed.has(change.shiftId)) throw errors.validation("That duty code is not allowed for this department.");
        const window = windowOn(windowsBy, change.employmentId, change.date);
        if (!window) throw errors.validation(`An employee is not in this department on ${change.date}.`);
        return { ...change, employeeId: window.employeeId, organizationId: window.organizationId, source: ENTRY_SOURCE.MANUAL };
      });

      const batchId = randomUUID();
      const result = await applyChanges(conn, actor, department, periods, changes, batchId);
      const tokens = await refreshTokens(conn, actor, periods, months, result.changedMonths);

      if (result.saved + result.cleared > 0) {
        await audit(actor, conn, ip, {
          entityId: periods.get(result.changedMonths[0]).id,
          eventType: "ROSTER_SAVED",
          summary: `Duty roster saved: ${result.saved} set, ${result.cleared} cleared`,
          newValues: { departmentId: department.id, months: result.changedMonths, saved: result.saved, cleared: result.cleared, batchId },
        });
      }
      return { saved: result.saved, cleared: result.cleared, periods: tokens };
    });
  },

  // Publishes one department-month. Head only (HR.ROSTER.PUBLISH).
  async publish(actor, input, { now = new Date() } = {}) {
    const data = publishSchema.parse(input);
    const department = await requireRosterRight(actor, PUBLISH, data.departmentId);
    const settings = await getLockSettings();
    const { ip } = await getRequestContext();

    return withTransaction(async (conn) => {
      const period = await rosterRepository.getPeriodForUpdate(department.id, data.month, conn);
      if (!period) throw errors.validation("Nothing to publish.");
      if (isLocked(data.month, now, settings)) throw lockedError();
      if (period.token !== data.token) throw staleError();
      if (period.status === PERIOD_STATUS.PUBLISHED) throw errors.conflict("Already published.");
      if (period.entryCount === 0) throw errors.validation("Nothing to publish.");
      await assertRosterMonthOpen(conn, department.id, data.month);

      const batchId = randomUUID();
      const baseline = await rosterRepository.insertPublishedBaseline(period.id, batchId, actor.id, conn);
      const token = await rosterRepository.markPublished(period.id, actor.id, conn);
      await audit(actor, conn, ip, {
        entityId: period.id,
        eventType: "ROSTER_PUBLISHED",
        summary: `Duty roster published: ${baseline} entries`,
        newValues: { departmentId: department.id, month: data.month, entries: baseline, batchId },
      });
      return { month: data.month, status: PERIOD_STATUS.PUBLISHED, entryCount: baseline, token };
    });
  },

  // Fills the EMPTY cells of a month from the previous month (weekday aligned, see rules/copy.js). dryRun only counts.
  async copyPreviousMonth(actor, input, { now = new Date() } = {}) {
    const data = copySchema.parse(input);
    const department = await requireRosterRight(actor, EDIT, data.departmentId);
    const settings = await getLockSettings();
    const { ip } = await getRequestContext();
    const month = data.month;
    const sourceMonth = previousMonthStart(month);
    if (isLocked(month, now, settings)) throw lockedError();

    // Reads the previous and the target month and plans the copy. `conn` is the transaction on a real run, undefined on a dry run.
    async function plan(conn) {
      const to = monthEnd(month);
      const people = await rosterRepository.listPeopleAll(actor.activeCampusId, department.id, month, to, undefined, conn);
      const ids = people.map((p) => p.employmentId);
      const [windows, source, target, approved] = await Promise.all([
        rosterRepository.listAssignmentWindows(department.id, ids, month, to, conn),
        rosterRepository.listEntriesForCopy(department.id, sourceMonth, monthEnd(sourceMonth), conn),
        rosterRepository.listEntriesForCopy(department.id, month, to, conn),
        rosterRepository.listApprovedShifts(department.id, conn),
      ]);
      const windowsBy = indexWindows(windows);
      const result = planCopy({
        targetMonth: month,
        employees: people.map((p) => ({ employmentId: p.employmentId })),
        sourceEntries: source,
        targetCells: target,
        allowedShiftIds: new Set(approved.map((s) => s.id)),
        assignmentOn: (employmentId, date) => Boolean(windowOn(windowsBy, employmentId, date)),
      });
      if (result.cells.length > COPY_MAX_CELLS) throw errors.validation("Too many cells to copy at once.");
      return { ...result, windowsBy };
    }

    if (data.dryRun) {
      const { cells, skipped } = await plan(undefined);
      return { sourceMonth, filled: cells.length, skipped, token: null };
    }

    return withTransaction(async (conn) => {
      await assertRosterMonthOpen(conn, department.id, month); // before the period row is created
      const period = await openPeriod(actor, conn, department, month, settings, now);
      const { cells, skipped, windowsBy } = await plan(conn); // planned after the period is locked: no two copies interleave
      const periods = new Map([[month, period]]);
      const changes = cells.map((cell) => {
        const window = windowOn(windowsBy, cell.employmentId, cell.date);
        return { ...cell, employeeId: window.employeeId, organizationId: window.organizationId, source: ENTRY_SOURCE.COPY };
      });
      const batchId = randomUUID();
      const result = await applyChanges(conn, actor, department, periods, changes, batchId);
      const [{ token }] = await refreshTokens(conn, actor, periods, [month], result.changedMonths);
      if (result.saved > 0) {
        await audit(actor, conn, ip, {
          entityId: period.id,
          eventType: "ROSTER_COPIED",
          summary: `Duty roster copied from the previous month: ${result.saved} cells`,
          newValues: { departmentId: department.id, month, sourceMonth, filled: result.saved, skipped, batchId },
        });
      }
      return { sourceMonth, filled: result.saved, skipped, token };
    });
  },
};
