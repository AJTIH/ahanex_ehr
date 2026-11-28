import "server-only";
import { errors } from "@/lib/errors";
import { attendanceRequestReadService } from "@/features/attendance-request/services/attendanceRequestReadService";
import { leaveDayReadService } from "@/features/leave-application/services/leaveDayReadService";
import * as rosterRepository from "@/features/roster/repositories/rosterRepository";
import { rosterReadService } from "@/features/roster/services/rosterReadService";
import * as myAttendanceRepository from "@/features/attendance/repositories/myAttendanceRepository";
import { attendanceRuleService } from "@/features/attendance/services/attendanceRuleService";
import { FIRST_MONTH, buildRows, currentMonthOf, monthBounds } from "@/features/attendance/rules/month-view";

// The ONE place that turns the reads into a month of attendance, for My attendance (one person), the employee view of Team attendance, and the team
// list (a summary per person). It does no authorization: the caller has already decided that the actor may see these people. Nothing is stored.
// The leave of the month (approved days = leave, waiting ones = a note) and the missed-punch requests and one-hour permissions of the month (approved = MPP / OHP,
// waiting = a note) are read with the roster and the punches, in the same step.
const HOUR = 3_600_000;
const IST_OFFSET_MS = 330 * 60_000;
const utcText = (ms) => new Date(ms).toISOString().replace("T", " ").replace("Z", "");
const addMonth = (month, delta) => {
  const [y, m] = month.split("-").map(Number);
  const total = y * 12 + (m - 1) + delta;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
};

// 'YYYY-MM' (blank = the current India month) -> the month's bounds and the current month; a month before 2020 or after the current one is refused.
export function resolveMonth(monthText, nowMs) {
  const current = currentMonthOf(nowMs);
  const wanted = monthText === undefined || monthText === null || monthText === "" ? current : String(monthText);
  const bounds = monthBounds(wanted);
  if (!bounds || bounds.month < FIRST_MONTH || bounds.month > current) throw errors.validation("Choose a month from January 2020 up to the current month.");
  return { bounds, current };
}

// The previous / next month and whether each may be opened. `firstMonth` is the earliest month that has anything to show (default January 2020).
export function monthNavigation(month, current, firstMonth = FIRST_MONTH) {
  return { canGoBack: month > FIRST_MONTH && month > firstMonth, canGoForward: month < current, previousMonth: addMonth(month, -1), nextMonth: addMonth(month, 1) };
}

// The days of the month inside the employment (joining to leaving).
export const daysWithin = (header, bounds) => bounds.days.filter((date) => date >= header.startedOn && (!header.endedOn || date <= header.endedOn));

const punchRange = (bounds) => {
  const firstMs = Date.parse(`${bounds.first}T00:00:00Z`) - IST_OFFSET_MS;
  const endMs = Date.parse(`${bounds.last}T00:00:00Z`) - IST_OFFSET_MS + 24 * HOUR;
  return [utcText(firstMs - 12 * HOUR), utcText(endMs + 12 * HOUR)];
};

// One person's month: { outsideEmployment, rule, rows, summary, hasPunches }. `header`: { employmentId, organizationId, startedOn, endedOn }.
export async function readEmployeeMonth({ campusId, header, bounds, nowMs }) {
  const days = daysWithin(header, bounds);
  if (days.length === 0) return { outsideEmployment: true, rule: null, rows: [], summary: null, hasPunches: false };
  const [from, to] = punchRange(bounds);
  const [rosterDays, holidays, punches, rules, leaveBy, requestBy] = await Promise.all([
    rosterReadService.getPublishedDays(header.employmentId, bounds.first, bounds.last),
    rosterRepository.listHolidays(campusId, header.organizationId, bounds.first, bounds.last),
    myAttendanceRepository.listPunches(header.employmentId, from, to),
    attendanceRuleService.resolveForOrganization(campusId, header.organizationId),
    leaveDayReadService.listForMany([header.employmentId], bounds.first, bounds.last),
    attendanceRequestReadService.listForMany([header.employmentId], bounds.first, bounds.last),
  ]);
  const outsideDays = bounds.days.filter((date) => !days.includes(date)).map((date) => ({ date, status: date < header.startedOn ? "NOT_JOINED" : "RESIGNED" }));
  const { rows, summary } = buildRows({ days, rosterDays, holidays, punches, rules, nowMs, outsideDays, leaveDays: leaveBy.get(header.employmentId) ?? [], requests: requestBy.get(header.employmentId) ?? {} });
  return {
    outsideEmployment: false,
    rule: { code: rules.ruleCode, graceDay: rules.lateGraceDayMinutes, graceMonth: rules.lateGraceMonthMinutes },
    rows,
    summary,
    hasPunches: punches.length > 0,
  };
}

function groupBy(list, key) {
  const map = new Map();
  for (const item of list) {
    if (!map.has(item[key])) map.set(item[key], []);
    map.get(item[key]).push(item);
  }
  return map;
}

// A page of people at once: Map employmentId -> { rows, summary } of the month, the same rows readEmployeeMonth gives (null when the month is outside their
// employment). Three reads for the whole page (roster, punches, leave) plus one holiday list and one rule per organization; never a query per person.
// `punchesReceivedBy` ('YYYY-MM-DD HH:MM:SS' UTC, optional; only the payroll run passes it): punches received after it are left out.
export async function readTeamDayRows({ campusId, people, bounds, nowMs, punchesReceivedBy = null }) {
  const result = new Map();
  const present = people.filter((person) => daysWithin(person, bounds).length > 0);
  for (const person of people) if (!present.includes(person)) result.set(person.employmentId, null);
  if (present.length === 0) return result;

  const ids = present.map((person) => person.employmentId);
  const [from, to] = punchRange(bounds);
  const organizations = [...new Set(present.map((person) => person.organizationId))];
  const [rosterAll, punchAll, leaveAll, requestAll, perOrganization] = await Promise.all([
    rosterRepository.listPublishedDaysForMany(ids, bounds.first, bounds.last),
    punchesReceivedBy ? myAttendanceRepository.listPunchesForMany(ids, from, to, undefined, punchesReceivedBy) : myAttendanceRepository.listPunchesForMany(ids, from, to),
    leaveDayReadService.listForMany(ids, bounds.first, bounds.last),
    attendanceRequestReadService.listForMany(ids, bounds.first, bounds.last),
    Promise.all(
      organizations.map(async (organizationId) => [
        organizationId,
        { holidays: await rosterRepository.listHolidays(campusId, organizationId, bounds.first, bounds.last), rules: await attendanceRuleService.resolveForOrganization(campusId, organizationId) },
      ]),
    ),
  ]);
  const rosterBy = groupBy(rosterAll, "employmentId");
  const punchBy = groupBy(punchAll, "employmentId");
  const orgData = new Map(perOrganization);
  for (const person of present) {
    const { holidays, rules } = orgData.get(person.organizationId);
    const { rows, summary } = buildRows({ days: daysWithin(person, bounds), rosterDays: rosterBy.get(person.employmentId) ?? [], holidays, punches: punchBy.get(person.employmentId) ?? [], rules, nowMs, leaveDays: leaveAll.get(person.employmentId) ?? [], requests: requestAll.get(person.employmentId) ?? {} });
    result.set(person.employmentId, { rows, summary });
  }
  return result;
}

// A page of people at once: Map employmentId -> the month's summary (null when the month is outside their employment). Built on readTeamDayRows, so the
// summary and the day rows can never disagree.
export async function readTeamSummaries(args) {
  const months = await readTeamDayRows(args);
  return new Map([...months].map(([employmentId, month]) => [employmentId, month ? month.summary : null]));
}
