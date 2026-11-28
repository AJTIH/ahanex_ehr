import "server-only";
import { holdsAnywhere } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { resolveScope, scopeAllows } from "@/lib/auth/scope";
import { auditSensitiveRead, requireSensitive } from "@/lib/auth/sensitive";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as wageRepository from "@/features/wage/repositories/wageRepository";
import { employeeService } from "@/features/employee/services/employeeService";
import { payHeadService } from "@/features/pay-head/services/payHeadService";
import { statutoryService } from "@/features/profile/services/statutoryService";
import { addDays, campusToday, dayBefore } from "@/features/employee/rules/termRules";
import { assertRangeOpenForEmployee, throughToday } from "@/features/payroll/services/payrollLockGuard";
import { fromCents, latestLineIds, readEnd, summarize, wagesShare } from "@/features/wage/rules/payLineRules";
import { addLineSchema, changeLineSchema, endLineSchema, idSchema } from "@/features/wage/validations/wage-validation";

// The pay lines of an Emp No are SENSITIVE: reading or writing them needs the role right (PAYROLL.VIEW, and PAYROLL.EDIT to change) AND the user's own
// "Allow sensitive-data access" switch, within the data scope of the employee (src/lib/auth/sensitive.js). A read writes one SENSITIVE_READ audit row;
// no audit row, log line or error message ever carries an amount, a total or a percentage.

const ENTITY = "employee_pay_lines";
const notFound = () => new AppError("Employee not found.", { code: "EMPLOYEE_NOT_FOUND", status: 404 });
const inCampus = (actor, subject) => Number(subject.campus_id) === Number(actor.activeCampusId);
const recordOf = (subject) => ({ organizationId: subject.organization_id, departmentId: subject.department_id });
const termOf = (subject) => ({ status: subject.status, termEnd: subject.term_end ?? null, leftOn: subject.left_on ?? null });

// A refusal that must stay on record even though the work around it fails: field-free, so nothing sensitive is written.
async function auditRefusal(actor, subject, summary) {
  const { ip } = await getRequestContext();
  await auditService.recordSafe({ actorUserId: actor.id, campusId: actor.activeCampusId ?? null, ipAddress: ip, eventType: "PERMISSION_DENIED", entityType: ENTITY, entityId: Number(subject.id), summary });
}

// Both keys for ONE employee: the switch and the role right (requireSensitive, audited), and the right's scope must cover the employee's
// organization or department. A write needs PAYROLL.EDIT and PAYROLL.VIEW, each within its own scope.
export async function authorizeWage(actor, subject, { write = false } = {}) {
  for (const code of write ? ["PAYROLL.VIEW", "PAYROLL.EDIT"] : ["PAYROLL.VIEW"]) {
    const scope = await requireSensitive(actor, code);
    if (!scopeAllows(scope, recordOf(subject), actor)) {
      await auditRefusal(actor, subject, `Denied ${code} (the employee is outside the user's scope)`);
      throw errors.forbidden();
    }
  }
}

const CHANGED = "This employee was changed by someone else. Refresh and try again.";
const lineNotFound = () => new AppError("Pay line not found.", { code: "PAY_LINE_NOT_FOUND", status: 404 });

async function loadSubject(actor, employeeId) {
  const subject = await wageRepository.getSubject(employeeId);
  if (!subject || !inCampus(actor, subject)) throw notFound();
  return subject;
}

function assertActive(subject) {
  if (subject.status !== "ACTIVE") throw errors.validation("Only the current term of an employee can change pay lines.");
}

// Every write runs in one transaction after the term row is locked: a renewal, a leave or another save of the same Emp No waits, and the checks cannot go stale.
// A deadlock or lock timeout means another save got there first: the same answer as a changed term.
async function inWageTransaction(callback) {
  try {
    return await withTransaction(callback);
  } catch (error) {
    if (error?.code === "ER_LOCK_DEADLOCK" || error?.code === "ER_LOCK_WAIT_TIMEOUT") throw errors.conflict(CHANGED);
    throw error;
  }
}

async function lockActiveTerm(employeeId, conn) {
  const locked = await wageRepository.lockTerm(employeeId, conn);
  if (!locked || locked.status !== "ACTIVE") throw errors.conflict(CHANGED);
}

// One audit row per change: the head, what was done and the day it takes effect. NEVER an amount, a total or a percentage.
async function audit(actor, conn, employeeId, { eventType = "UPDATE", summary, values }) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, eventType, entityType: ENTITY, entityId: Number(employeeId), summary, newValues: values }, conn);
}

// The line must be the open one of its head (not voided, no end day) when the term is locked.
async function openLine(lineId, conn) {
  const line = await wageRepository.getLine(lineId, conn);
  if (!line || line.voidedAt) throw errors.conflict(CHANGED);
  if (line.effectiveTo !== null) throw errors.validation("This pay line has ended. Add a new line from a later day.");
  return line;
}

const SCHEMES = [
  ["pf", "Provident Fund (PF)"],
  ["esi", "ESI"],
  ["nps", "NPS"],
  ["lwf", "Labour Welfare Fund (LWF)"],
];

// The statutory registrations (PF, ESI, NPS, LWF) of the person, for the Wages detail. They are PROFILE data with their own right, so they come from the
// profile's statutory service (its own access check, scope and audit) and only as status and the last four characters, never a whole number. Without
// HR.PROFILE.VIEW and HR.SENSITIVE.VIEW (and the user's switch, which that service checks) the answer is { restricted: true }.
async function registrationsOf(actor, personId) {
  if (!holdsAnywhere(actor, "HR.PROFILE.VIEW") || !holdsAnywhere(actor, "HR.SENSITIVE.VIEW")) return { restricted: true };
  try {
    const result = await statutoryService.get(actor, personId);
    if (result.restricted) return { restricted: true };
    return { restricted: false, schemes: SCHEMES.map(([key, label]) => ({ key, label, registered: Boolean(result.fields[key].status), hasNumber: Boolean(result.fields[key].present), last4: result.fields[key].last4 ?? null })) };
  } catch (error) {
    if (error?.code === "FORBIDDEN" || error?.code === "PERSON_NOT_FOUND") return { restricted: true }; // outside the profile's scope: the wages still open, the numbers do not
    throw error;
  }
}

// Whether the actor holds both keys for this employee, without throwing or auditing (decides what to show).
function holdsBothKeys(actor, subject, code) {
  if (!actor.sensitiveAccess) return false;
  return scopeAllows(resolveScope(actor, code), recordOf(subject), actor);
}

export const wageService = {
  // One page of the employees the actor may view (employeeService.list: the View right, the data scope, only people with an ACTIVE term unless the
  // status filter says otherwise). The list holds NO amount. `lineCount` is shown only to someone who holds both keys for that employee, so the list
  // never reveals whether a person has a salary on file; everyone else gets null and `showCounts` false.
  async list(actor, query = {}) {
    const result = await employeeService.list(actor, query);
    const showCounts = Boolean(actor.sensitiveAccess) && holdsAnywhere(actor, "PAYROLL.VIEW");
    const counts = showCounts ? await wageRepository.countLinesByEmployee(result.items.map((item) => item.id)) : new Map();
    const scope = resolveScope(actor, "PAYROLL.VIEW");
    const items = result.items.map((item) => {
      const allowed = showCounts && scopeAllows(scope, { organizationId: item.organization_id, departmentId: item.department_id }, actor);
      return { ...item, lineCount: allowed ? (counts.get(Number(item.id)) ?? 0) : null };
    });
    return { ...result, items, showCounts };
  },

  // The pay lines of one term. Without the switch or the PAYROLL.VIEW right the answer is { restricted: true } and nothing is read (the same as the Bank
  // section of the profile); an employee outside the right's scope is FORBIDDEN (audited). One SENSITIVE_READ audit row is written in the same transaction.
  async get(actor, rawEmployeeId) {
    const employeeId = idSchema.parse(rawEmployeeId);
    const subject = await wageRepository.getSubject(employeeId);
    if (!subject || !inCampus(actor, subject)) throw notFound();
    if (!actor.sensitiveAccess || !holdsAnywhere(actor, "PAYROLL.VIEW")) return { restricted: true };
    await authorizeWage(actor, subject);

    const readOnly = subject.status !== "ACTIVE";
    const canEdit = !readOnly && holdsBothKeys(actor, subject, "PAYROLL.EDIT");
    const today = campusToday();
    const term = termOf(subject);

    const lines = await withTransaction(async (conn) => {
      const rows = await wageRepository.listLines(employeeId, conn);
      await auditSensitiveRead(actor, { entityType: ENTITY, entityId: employeeId, fields: ["salary"] }, conn);
      return rows;
    });
    const { current, upcoming, history, grossCents, recoveriesCents } = summarize(lines, term, today);
    const heads = canEdit ? (await payHeadService.listActive(actor)).map((head) => ({ id: Number(head.id), name: head.name, kind: head.kind })) : [];
    // What each line may be given on screen: only an open line is changed or ended, only the latest line of a head is voided (the service checks again).
    const latest = latestLineIds(lines);
    const mark = (list) => list.map((line) => ({ ...line, canChange: !line.voidedAt && line.effectiveTo === null, canVoid: latest.has(line.id) }));
    // "Copy from previous term" is offered to an editor on a current term that has no pay line yet and follows an earlier term.
    const canCopy = canEdit && Boolean(subject.previous_employee_id) && !lines.some((line) => !line.voidedAt);
    const statutory = await registrationsOf(actor, Number(subject.person_id));

    return {
      restricted: false,
      employee: { id: Number(subject.id), employeeNo: subject.employee_no, fullName: subject.full_name, status: subject.status, termStart: subject.term_start, termEnd: subject.term_end ?? null, leftOn: subject.left_on ?? null },
      readOnly,
      canEdit,
      canCopy,
      today,
      current: mark(current),
      upcoming: mark(upcoming),
      history: mark(history),
      grossAmount: fromCents(grossCents),
      recoveriesAmount: fromCents(recoveriesCents),
      netAmount: fromCents(grossCents - recoveriesCents), // gross minus the recoveries HR entered; PF, ESI, Profession Tax and TDS are not calculated yet
      wagesShare: wagesShare(current),
      statutory,
      heads,
    };
  },

  // A new pay line: a head, a monthly amount and the day it starts (design 3.3). Needs both keys with PAYROLL.EDIT, an ACTIVE term and no overlap with
  // another line of the same head.
  async addLine(actor, rawEmployeeId, input) {
    const employeeId = idSchema.parse(rawEmployeeId);
    const data = addLineSchema.parse(input);
    const subject = await loadSubject(actor, employeeId);
    await authorizeWage(actor, subject, { write: true });
    assertActive(subject);
    const head = await payHeadService.findActive(actor, data.payHeadId);
    if (!head) throw errors.validation("Choose an active pay head.");
    if (data.effectiveFrom < subject.term_start) throw errors.validation(`The pay line cannot start before ${subject.term_start}, when this term started.`);
    return inWageTransaction(async (conn) => {
      await lockActiveTerm(employeeId, conn);
      const clash = (await wageRepository.listLinesOfHead(employeeId, data.payHeadId, conn)).find((line) => line.effectiveTo === null || line.effectiveTo >= data.effectiveFrom);
      if (clash) throw errors.conflict(`This employee already has a pay line for this head from ${clash.effectiveFrom}.`);
      // An open-ended line pays every month from its start: each of them up to today must be an open payroll month.
      await assertRangeOpenForEmployee(conn, employeeId, data.effectiveFrom, throughToday(data.effectiveFrom));
      const id = await wageRepository.insertLine({ employeeId, payHeadId: data.payHeadId, amount: data.amount, effectiveFrom: data.effectiveFrom, createdBy: actor.id }, conn);
      await audit(actor, conn, employeeId, { eventType: "CREATE", summary: "Pay line added", values: { payHeadId: data.payHeadId, action: "ADDED", effectiveFrom: data.effectiveFrom } });
      return { id, employeeId };
    });
  },

  // A new amount from a later day: the open line of the head is closed the day before and a new line starts (history is never edited).
  async changeLine(actor, rawLineId, input) {
    const lineId = idSchema.parse(rawLineId);
    const data = changeLineSchema.parse(input);
    const line = await wageRepository.getLine(lineId);
    if (!line) throw lineNotFound();
    const subject = await loadSubject(actor, line.employeeId);
    await authorizeWage(actor, subject, { write: true });
    assertActive(subject);
    return inWageTransaction(async (conn) => {
      await lockActiveTerm(line.employeeId, conn);
      const open = await openLine(lineId, conn);
      if (data.effectiveFrom <= open.effectiveFrom) throw errors.validation(`The change must take effect after ${open.effectiveFrom}, when this line started.`);
      await assertRangeOpenForEmployee(conn, line.employeeId, data.effectiveFrom, throughToday(data.effectiveFrom)); // the amount changes from the new start on
      await wageRepository.setEffectiveTo(lineId, dayBefore(data.effectiveFrom), conn);
      const id = await wageRepository.insertLine({ employeeId: line.employeeId, payHeadId: open.payHeadId, amount: data.amount, effectiveFrom: data.effectiveFrom, replacesLineId: lineId, createdBy: actor.id }, conn);
      await audit(actor, conn, line.employeeId, { summary: "Pay line changed", values: { payHeadId: open.payHeadId, action: "CHANGED", effectiveFrom: data.effectiveFrom } });
      return { id, employeeId: line.employeeId };
    });
  },

  // The open line stops on a day the user chooses (not before it started). The same head can be added again from a later day.
  async endLine(actor, rawLineId, input) {
    const lineId = idSchema.parse(rawLineId);
    const data = endLineSchema.parse(input);
    const line = await wageRepository.getLine(lineId);
    if (!line) throw lineNotFound();
    const subject = await loadSubject(actor, line.employeeId);
    await authorizeWage(actor, subject, { write: true });
    assertActive(subject);
    return inWageTransaction(async (conn) => {
      await lockActiveTerm(line.employeeId, conn);
      const open = await openLine(lineId, conn);
      if (data.effectiveTo < open.effectiveFrom) throw errors.validation(`The line cannot end before ${open.effectiveFrom}, when it started.`);
      const firstUnpaid = addDays(data.effectiveTo, 1); // the line stops paying from the day after its end
      await assertRangeOpenForEmployee(conn, line.employeeId, firstUnpaid, throughToday(firstUnpaid));
      await wageRepository.setEffectiveTo(lineId, data.effectiveTo, conn);
      await audit(actor, conn, line.employeeId, { summary: "Pay line ended", values: { payHeadId: open.payHeadId, action: "ENDED", effectiveTo: data.effectiveTo } });
      return { id: lineId, employeeId: line.employeeId };
    });
  },

  // "Entered by mistake": only the LATEST line of a head. Its amount and dates stay as recorded; it no longer counts. The line it had closed
  // (the day before its start) is reopened. Then the right line is entered.
  async voidLine(actor, rawLineId) {
    const lineId = idSchema.parse(rawLineId);
    const line = await wageRepository.getLine(lineId);
    if (!line) throw lineNotFound();
    const subject = await loadSubject(actor, line.employeeId);
    await authorizeWage(actor, subject, { write: true });
    assertActive(subject);
    return inWageTransaction(async (conn) => {
      await lockActiveTerm(line.employeeId, conn);
      const fresh = await wageRepository.getLine(lineId, conn);
      if (!fresh || fresh.voidedAt) throw errors.conflict(CHANGED);
      const ofHead = await wageRepository.listLinesOfHead(line.employeeId, fresh.payHeadId, conn); // not voided, newest first
      if (ofHead[0]?.id !== fresh.id) throw errors.validation("Only the latest pay line of a head can be voided.");
      // Reopen only the line this one REPLACED (a change closed it the day before). A line HR ended on purpose and then re-added the head from the next day is left ended.
      const replaced = fresh.replacesLineId ? ofHead.find((candidate) => candidate.id === fresh.replacesLineId) : null;
      const reopens = Boolean(replaced && replaced.effectiveTo !== null && replaced.effectiveTo === dayBefore(fresh.effectiveFrom));
      // Voiding changes every day the line covered. A reopened line pays again with no end, so then everything from the earlier start to today is checked.
      if (reopens) {
        const start = replaced.effectiveFrom < fresh.effectiveFrom ? replaced.effectiveFrom : fresh.effectiveFrom;
        await assertRangeOpenForEmployee(conn, line.employeeId, start, throughToday(start));
      } else {
        await assertRangeOpenForEmployee(conn, line.employeeId, fresh.effectiveFrom, fresh.effectiveTo ?? throughToday(fresh.effectiveFrom));
      }
      await wageRepository.voidLine(lineId, actor.id, conn);
      if (reopens) await wageRepository.setEffectiveTo(replaced.id, null, conn);
      await audit(actor, conn, line.employeeId, { summary: "Pay line voided", values: { payHeadId: fresh.payHeadId, action: "VOIDED", effectiveFrom: fresh.effectiveFrom } });
      return { id: lineId, employeeId: line.employeeId };
    });
  },

  // A new term (renewal / conversion) starts with no lines: copy the ones in force on the previous term's last day, from the new term's start, for heads that
  // are still active. The actor needs both keys for the previous term too.
  async copyFromPreviousTerm(actor, rawEmployeeId) {
    const employeeId = idSchema.parse(rawEmployeeId);
    const subject = await loadSubject(actor, employeeId);
    await authorizeWage(actor, subject, { write: true });
    assertActive(subject);
    if (!subject.previous_employee_id) throw errors.validation("There is no previous term to copy from.");
    const previous = await loadSubject(actor, subject.previous_employee_id);
    await authorizeWage(actor, previous);
    const lastDay = previous.left_on ?? previous.term_end ?? null;
    return inWageTransaction(async (conn) => {
      await lockActiveTerm(employeeId, conn);
      if ((await wageRepository.listLines(employeeId, conn)).some((line) => !line.voidedAt)) throw errors.validation("This term already has pay lines.");
      const term = termOf(previous);
      // In force on the last day; with no last day on record (an imported closed term) only an open line counts. Never more than one line per head: the newest,
      // so the new term cannot start with two open lines of one head.
      const candidates = (await wageRepository.listLines(previous.id, conn)).filter((line) => {
        if (line.voidedAt || (lastDay && line.effectiveFrom > lastDay)) return false;
        const end = readEnd(line, term);
        return lastDay === null ? end === null : end === null || end >= lastDay;
      });
      const newestOfHead = new Map();
      for (const line of candidates) {
        const best = newestOfHead.get(line.payHeadId);
        if (!best || line.effectiveFrom > best.effectiveFrom || (line.effectiveFrom === best.effectiveFrom && Number(line.id) > Number(best.id))) newestOfHead.set(line.payHeadId, line);
      }
      const inForce = [...newestOfHead.values()];
      if (inForce.length === 0) throw errors.validation("The previous term has no pay lines in force to copy.");
      await assertRangeOpenForEmployee(conn, employeeId, subject.term_start, throughToday(subject.term_start)); // the copies are open-ended from the term start
      let copied = 0;
      let skipped = 0;
      const active = new Map();
      for (const line of inForce) {
        if (!active.has(line.payHeadId)) active.set(line.payHeadId, Boolean(await payHeadService.findActive(actor, line.payHeadId)));
        if (!active.get(line.payHeadId)) {
          skipped += 1;
          continue;
        }
        await wageRepository.insertLine({ employeeId, payHeadId: line.payHeadId, amount: line.amount, effectiveFrom: subject.term_start, createdBy: actor.id }, conn);
        copied += 1;
      }
      await audit(actor, conn, employeeId, { eventType: "CREATE", summary: "Pay lines copied from the previous term", values: { action: "COPIED", copied, skipped, fromEmployeeId: Number(previous.id), effectiveFrom: subject.term_start } });
      return { copied, skipped, employeeId };
    });
  },
};
