import "server-only";
import { errors } from "@/lib/errors";
import { readTeamDayRows } from "@/features/attendance/services/attendanceMonthReader";
import * as wageRepository from "@/features/wage/repositories/wageRepository";
import { fromCents, readEnd } from "@/features/wage/rules/payLineRules";
import * as payrollRunRepository from "@/features/payroll/repositories/payrollRunRepository";
import { monthBoundsOf } from "@/features/payroll/rules/month";
import { organizationRanges, organizationsOfDays } from "@/features/payroll/rules/day-organizations";
import { paidDaysOf } from "@/features/payroll/rules/paid-days";
import { prorate, sumCents } from "@/features/payroll/rules/proration";

// The per-employee calculation of a payroll run (design 4.5, slice 1: no statutory amount). It writes nothing and checks no right: the run job calls it
// for the paying terms of a locked DEPARTMENT and month (payrollRunRepository.listEmployeesForDepartment) and stores the result. Attendance is not stored
// in this system, so the day result comes from the attendance month view (readTeamDayRows: the same rows My attendance and the Attendance sheet show),
// read once per chunk.
//
//   one payslip      design-hr-payroll-by-department 4.3: a term has ONE line a month, in the run of its paying department (the department of its
//                    assignment on the last day it is employed in the month). The run lists only its paying terms, so this file never splits a month.
//   days that count  the calendar days of the month inside the term and its employment (joining to leaving) AND inside ANY of the term's assignments
//                    (a move in the month changes nothing: Rani, Nursing to ICU on 12 Oct, has all 31 days on ICU's line). daysInPeriod is always the
//                    month's length.
//   calendar         PER ORGANIZATION (owner decision 2026-11-26): each counted day is read with the holidays and attendance rules of the organization the
//                    person was in on that day (rules/day-organizations.js), whichever organization pays the line. Rani, Hospital until 11 Oct and College
//                    from 12 Oct, paid by the College: 5 Oct is the Hospital's holiday for her, 20 Oct follows the College's rules. The attendance month view
//                    is read once per (employment, organization) over that organization's first to last counted day, so the monthly late-grace allowance of
//                    an organization's rule covers that organization's days only.
//   paid / LOP days  rules/paid-days.js on those days' rows.
//   earnings         each pay line in force in the month (not voided; the newest line of a head when a change falls inside the month, as the wages
//                    screen reads it). FIXED head = prorate(amount, paidDays, daysInPeriod); VARIABLE head = as entered.
//   deductions       the DEDUCTION heads as entered (not prorated).
//   monthly heads    VARIABLE earnings and deductions are monthly figures, taken on this one line (when it has counted days: a zero-day line takes none).
//   net              gross - deductions; below zero is kept (not clipped) and makes the line an EXCEPTION.
// A line is an EXCEPTION when it has an exception note; an OK line has no note or only the loss-of-pay note (NOTES.lop; payrollRunRepository.setExcluded
// relies on this). Loss of pay alone never makes an exception.

export const NOTES = Object.freeze({
  NO_DAYS: "No assigned days in the month",
  NO_ATTENDANCE: "No attendance result for the month",
  NO_PAY_LINES: "No pay lines in force",
  NEGATIVE_NET: "Net pay is below zero",
  // The only note an OK line can carry (payrollRunRepository.setExcluded recognises exactly this text when it restores OK / EXCEPTION).
  lop: (days) => `${days} loss-of-pay day(s)`,
  unsettled: (n) => `${n} day${n === 1 ? "" : "s"} without a settled attendance status (not rostered, missed punch or in progress), counted as loss of pay`,
});
const NOTE_MAX = 300;

const maxOf = (list) => list.filter(Boolean).reduce((a, b) => (b > a ? b : a));
const minOf = (list) => list.filter(Boolean).reduce((a, b) => (b < a ? b : a));

// The days of the month the term is employed: from its start (and the employment's) to its leaving day, its term end when it is no longer ACTIVE
// (as the pay lines read it, payLineRules.readEnd), and the employment's end. -> { from, to } | null.
// `to` is rules/paying-department.lastEmployedDay (the day that picks the paying department): keep the two in step.
export function termWindow(employee, bounds) {
  const from = maxOf([bounds.first, employee.termStart, employee.startedOn]);
  const to = minOf([bounds.last, employee.leftOn, employee.status !== "ACTIVE" ? employee.termEnd : null, employee.endedOn]);
  return from <= to ? { from, to } : null;
}

// The pay lines in force on some day of the month, one per head (the newest by start day, then id: the wages rule, payLineRules.latestLineIds).
export function linesInForce(lines, term, bounds) {
  const newest = new Map();
  for (const line of lines) {
    if (line.voidedAt || line.effectiveFrom > bounds.last) continue;
    const end = readEnd(line, term);
    if (end !== null && end < bounds.first) continue;
    const best = newest.get(line.payHeadId);
    if (!best || line.effectiveFrom > best.effectiveFrom || (line.effectiveFrom === best.effectiveFrom && Number(line.id) > Number(best.id))) newest.set(line.payHeadId, line);
  }
  return [...newest.values()].sort((a, b) => a.headName.localeCompare(b.headName) || a.payHeadId - b.payHeadId);
}

const inSpan = (date, span) => date >= span.from && date <= span.to;

// The days the line counts: the days of the term's window that fall inside some assignment of the term.
export function countedDays(window, spans, bounds) {
  return window ? bounds.days.filter((date) => date >= window.from && date <= window.to && spans.some((span) => inSpan(date, span))) : [];
}

// Pure core: one term's line and items, for the run of its paying department.
//   Call shape: { employee, departmentId, organizationId, bounds, spans, dayRows, payLines, natures, unpaidLeaveCodes }.
//   departmentId / organizationId: the run's department and that department's organization. They name the run only and are not read here: the run
//                    lists the department's paying terms, so the line counts every assigned day of the month whatever the department of each day (4.3).
//   spans:   the term's assignments overlapping its window ([{ assignmentId, departmentId, organizationId, from, to }]).
//   dayRows: Map date -> day row of the month view (each day as its own organization's calendar reads it), or null when there is no attendance result.
//   payLines: wageRepository.listLines rows; natures: Map payHeadId -> 'FIXED' | 'VARIABLE'; unpaidLeaveCodes: codes of unpaid leave types.
export function buildLine({ employee, bounds, spans, dayRows, payLines, natures, unpaidLeaveCodes }) {
  const daysInPeriod = bounds.days.length;
  const window = termWindow(employee, bounds);
  const counted = countedDays(window, spans, bounds);
  // The assignment of the line: the last one in the month (the latest end, then the highest id), which is the paying assignment.
  const lastSpan = [...spans].sort((a, b) => (a.to < b.to ? -1 : a.to > b.to ? 1 : a.assignmentId - b.assignmentId)).pop();
  // Monthly heads (VARIABLE earnings, deductions) are taken on this one line, when it has counted days.
  const takesMonthly = counted.length > 0;
  const notes = [];

  let paidDays = 0;
  let lopDays = 0;
  if (counted.length === 0) {
    notes.push(NOTES.NO_DAYS);
  } else {
    const rows = counted.map((date) => dayRows?.get(date) ?? null);
    if (rows.some((row) => row === null)) {
      notes.push(NOTES.NO_ATTENDANCE);
      lopDays = counted.length;
    } else {
      const days = paidDaysOf(rows, unpaidLeaveCodes);
      paidDays = days.paidDays;
      lopDays = days.lopDays;
      if (days.unsettledDays > 0) notes.push(NOTES.unsettled(days.unsettledDays));
    }
  }

  const term = { status: employee.status, termEnd: employee.termEnd ?? null, leftOn: employee.leftOn ?? null };
  // The lines in force inside the term's window (a raise dated after leaving, or a line ended before joining, never counts).
  const inForce = linesInForce(payLines, term, window ? { first: window.from, last: window.to } : bounds);
  if (inForce.length === 0) notes.push(NOTES.NO_PAY_LINES);
  const items = [];
  for (const line of inForce) {
    const base = { payHeadId: line.payHeadId, headName: line.headName, kind: line.kind };
    if (line.kind === "EARNING") {
      if ((natures.get(line.payHeadId) ?? "FIXED") === "FIXED") items.push({ ...base, amount: prorate(line.amount, paidDays, daysInPeriod) });
      else if (takesMonthly) items.push({ ...base, amount: line.amount });
    } else if (takesMonthly) {
      items.push({ ...base, kind: "DEDUCTION", amount: line.amount });
    }
  }

  const gross = sumCents(items.filter((item) => item.kind === "EARNING").map((item) => item.amount));
  const deductions = sumCents(items.filter((item) => item.kind === "DEDUCTION").map((item) => item.amount));
  const netCents = centsOf(gross) - centsOf(deductions);
  if (netCents < 0) notes.push(NOTES.NEGATIVE_NET);
  // Loss of pay alone keeps the line OK (owner ruling); the note says so, after any exception note.
  const status = notes.length > 0 ? "EXCEPTION" : "OK";
  if (lopDays > 0) notes.push(NOTES.lop(lopDays));

  return {
    line: {
      employeeId: employee.employeeId,
      employmentId: employee.employmentId,
      assignmentId: lastSpan ? lastSpan.assignmentId : null,
      daysInPeriod,
      paidDays,
      lopDays,
      gross,
      deductions,
      net: fromCents(netCents),
      status,
      note: notes.length > 0 ? notes.join("; ").slice(0, NOTE_MAX) : null,
    },
    items,
  };
}

// "1500.10" -> 150010 for the non-negative sums sumCents returns.
function centsOf(text) {
  const [rupees, paise = "0"] = text.split(".");
  return Number(rupees) * 100 + Number(paise.padEnd(2, "0"));
}

const segmentKey = (segment) => `${segment.employmentId}:${segment.organizationId}`;

// A chunk of the paying terms of one department and month -> [{ line, items }] in the same order. `organizationId` is the paying department's
// organization; it names the run only. The calendar is PER ORGANIZATION: each counted day is read with the holidays and attendance rules of the organization
// the person was in that day (rules/day-organizations.js), so a person who moved between organizations in the month has the first part read under the first
// organization and the rest under the second, on one line. The attendance month view (readTeamDayRows, keyed by employment) is read once per pass: pass 1
// holds every employment's first organization, pass 2 the second of those who changed organization, and so on (almost always just pass 1). The other reads are
// one span and one pay-line read per term. A read error throws (the job marks the run FAILED); missing data for one person is an EXCEPTION line and the
// others go on.
// `punchesReceivedBy` ('YYYY-MM-DD HH:MM:SS' UTC, optional): the run job passes the lock time, so a device punch that arrives after the lock never changes it.
export async function calculateEmployees({ employees, month, departmentId, organizationId, nowMs = Date.now(), punchesReceivedBy = null }) {
  const bounds = monthBoundsOf(month);
  if (!bounds) throw errors.validation("Choose a month (YYYY-MM).");
  if (!employees || employees.length === 0) return [];
  const campusId = employees[0].campusId;

  const prepared = [];
  for (const employee of employees) {
    const window = termWindow(employee, bounds);
    const spans = window ? await payrollRunRepository.assignmentSpans(employee.employeeId, window.from, window.to) : [];
    const payLines = await wageRepository.listLines(employee.employeeId);
    // Date -> organization for each counted day: whose calendar reads it.
    const owners = organizationsOfDays(spans, countedDays(window, spans, bounds));
    prepared.push({ employee, spans, payLines, owners });
  }

  // One attendance person per (employment, organization): attendance belongs to the employment (two terms of one employment in a month read the same days),
  // over the first to the last day that organization owns across those terms.
  const segmentsOf = new Map(); // employmentId -> Map organizationId -> { employmentId, organizationId, startedOn, endedOn }
  for (const { employee, owners } of prepared) {
    for (const range of organizationRanges(owners)) {
      if (!segmentsOf.has(employee.employmentId)) segmentsOf.set(employee.employmentId, new Map());
      const own = segmentsOf.get(employee.employmentId);
      const known = own.get(range.organizationId);
      own.set(
        range.organizationId,
        known ? { ...known, startedOn: minOf([known.startedOn, range.startedOn]), endedOn: maxOf([known.endedOn, range.endedOn]) } : { employmentId: employee.employmentId, ...range },
      );
    }
  }
  const perEmployment = [...segmentsOf.values()].map((byOrganization) => [...byOrganization.values()]);
  const passes = perEmployment.reduce((most, list) => Math.max(most, list.length), 0);
  const [passResults, unpaidLeaveCodes, natures] = await Promise.all([
    Promise.all(
      Array.from({ length: passes }, (_, pass) =>
        readTeamDayRows({ campusId, people: perEmployment.filter((list) => list[pass]).map((list) => list[pass]), bounds, nowMs, ...(punchesReceivedBy ? { punchesReceivedBy } : {}) }),
      ),
    ),
    payrollRunRepository.listUnpaidLeaveCodes(campusId),
    payrollRunRepository.listHeadNatures(prepared.flatMap((p) => p.payLines.map((line) => line.payHeadId))),
  ]);

  // Segment key -> Map date -> day row, as that organization's calendar reads the segment's days.
  const rowsOf = new Map();
  passResults.forEach((result, pass) => {
    for (const list of perEmployment) {
      const segment = list[pass];
      const monthView = segment ? result.get(segment.employmentId) : null;
      if (monthView) rowsOf.set(segmentKey(segment), new Map(monthView.rows.map((row) => [row.date, row])));
    }
  });

  return prepared.map(({ employee, spans, payLines, owners }) => {
    // Each counted day takes its row from the read of the organization that owns the day; a day with no row stays out (the line notes "No attendance result").
    const dayRows = new Map();
    for (const [date, owner] of owners) {
      const row = rowsOf.get(segmentKey({ employmentId: employee.employmentId, organizationId: owner }))?.get(date);
      if (row) dayRows.set(date, row);
    }
    return buildLine({ employee, departmentId, organizationId, bounds, spans, dayRows, payLines, natures, unpaidLeaveCodes });
  });
}

// One term: { line, items }.
export async function calculateEmployee({ employee, month, departmentId, organizationId, nowMs }) {
  const [result] = await calculateEmployees({ employees: [employee], month, departmentId, organizationId, nowMs });
  return result;
}

export const payrollCalcService = { calculateEmployee, calculateEmployees };
