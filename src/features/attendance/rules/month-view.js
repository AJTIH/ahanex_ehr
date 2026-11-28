// What the My attendance screen shows for one month, shaped from the engine's results. Pure: no I/O, no clock of its own (`nowMs` is passed in).
// The engine (day-status.js, day-explain.js) decides what a day means; this file only picks the duty plan of each day, formats the times and counts.
import { DAY_STATUS, HR_CODE_LABEL, STATUS_LABEL, statusCodeOf } from "@/features/attendance/constants/attendance-rule-constants";
import { deriveMonth, shiftTimes } from "@/features/attendance/rules/day-status";
import { explainDay } from "@/features/attendance/rules/day-explain";
import { regulariseDeadline } from "@/features/attendance/rules/unauthorised";
import { dayTone, weekOffLabel } from "@/features/roster/constants/roster-text";
import { datesBetween, weekdayOf } from "@/features/roster/rules/calendar";

const MINUTE = 60_000;
const IST_OFFSET_MS = 330 * MINUTE;
const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;
export const FIRST_MONTH = "2020-01";

// The India calendar date and clock of an instant.
export function istParts(ms) {
  const iso = new Date(ms + IST_OFFSET_MS).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}
export const currentMonthOf = (nowMs) => istParts(nowMs).date.slice(0, 7);

// 'YYYY-MM' -> { month, first, last, days } or null when the text is not a month.
export function monthBounds(monthText) {
  const match = MONTH_PATTERN.exec(String(monthText ?? ""));
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const first = `${match[1]}-${match[2]}-01`;
  const last = `${match[1]}-${match[2]}-${String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, "0")}`;
  return { month: `${match[1]}-${match[2]}`, first, last, days: datesBetween(first, last) };
}

// The duty plan the engine takes for one date. A published roster entry decides (a work shift, a weekly off, another off); with none, a holiday of the
// calendar reads as a holiday; otherwise the day is not rostered.
export function planFor(rosterDay, holidayName) {
  if (rosterDay?.kind === "WORK") {
    return {
      kind: "WORK",
      code: rosterDay.code,
      name: rosterDay.name,
      startTime: rosterDay.startTime,
      endTime: rosterDay.endTime,
      crossesMidnight: Boolean(rosterDay.crossesMidnight),
      inWindowStart: rosterDay.inWindowStart ?? null,
      inWindowEnd: rosterDay.inWindowEnd ?? null,
      outWindowStart: rosterDay.outWindowStart ?? null,
      outWindowEnd: rosterDay.outWindowEnd ?? null,
    };
  }
  if (rosterDay?.kind === "WEEKLY_OFF" || rosterDay?.kind === "OTHER_OFF") return { kind: rosterDay.kind, code: rosterDay.code, name: rosterDay.name };
  if (holidayName) return { kind: "HOLIDAY", name: holidayName };
  return { kind: "NONE" };
}

export function planText(plan) {
  switch (plan.kind) {
    case "WORK":
      return `${plan.code} — ${plan.name} ${plan.startTime}–${plan.endTime}`;
    case "WEEKLY_OFF":
      return `${plan.code} — Week off`;
    case "OTHER_OFF":
      return `${plan.code} — Night / other off`;
    case "HOLIDAY":
      return `Holiday: ${plan.name}`;
    default:
      return "No duty planned";
  }
}

// "7h 55m", "45m", "8h"; an em dash when there is no worked time.
export function workedText(minutes) {
  if (!minutes || minutes <= 0) return "—";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h ${m}m`;
}

// "09:05", with "(next day)" / "(previous day)" when the instant falls on another India date than the row.
export function clockCell(ms, rowDate) {
  if (ms === null || ms === undefined) return "—";
  const { date, time } = istParts(ms);
  return date === rowDate ? time : date > rowDate ? `${time} (next day)` : `${time} (previous day)`;
}

const deviceText = (p) => (p.deviceAlias ? (p.deviceArea ? `${p.deviceAlias} · ${p.deviceArea}` : p.deviceAlias) : "Device not named");

// The leave of a day as the engine takes it, from one row of the leave read. A code the leave type has not been given falls back to the type's own code
// (a half day falls back to the full-day code, and the "no punch" half to the half-day code).
function leaveOf(row) {
  const full = row.attendanceCode ?? row.typeCode;
  const half = row.halfDayCode ?? full;
  return { tenths: row.tenths, name: row.typeName, code: full, halfCode: half, halfNoPunchCode: row.halfDayNoPunchCode ?? half, typeCode: row.typeCode };
}

// The words of a day's status: an unauthorised absence says so; a day of leave is named by its leave type (a half day says "half day"); everything else uses the
// status's own words (a half-leave day that is not settled yet is still "In progress" / "Upcoming").
function statusLabelOf(result) {
  if (result.unauthorised) return "Unauthorised absence";
  if (result.permissionUsed && (result.status === DAY_STATUS.PRESENT || result.status === DAY_STATUS.PRESENT_LATE_GRACE)) return "Present, one-hour permission";
  if (result.status === DAY_STATUS.ON_LEAVE && result.leaveName) return result.leaveName;
  if ((result.status === DAY_STATUS.HALF_LEAVE || result.status === DAY_STATUS.HALF_LEAVE_NO_PUNCH) && result.leaveName) return `${result.leaveName} (half day)`;
  return STATUS_LABEL[result.status] ?? result.status;
}

// days: ['YYYY-MM-DD'] (the days to show, already clipped to the employment), rosterDays: [{date, ...}], holidays: [{date, name}],
// punches: [{ punchedAtMs, deviceAlias, deviceArea }], rules: the engine's rules. outsideDays: [{ date, status: 'NOT_JOINED' | 'RESIGNED' }], the days of the month
// before joining / after leaving: they get a row each (NJ / RD on the sheet) and are not counted in the summary.
// leaveDays: [{ date, tenths: 10 | 5, status: 'APPROVED' | 'PENDING', typeCode, typeName, attendanceCode, halfDayCode, halfDayNoPunchCode }] - the leave of the month:
// an APPROVED day is leave (the leave type's code on the sheet), a PENDING one is only noted ("waiting for approval") and the day keeps its normal status.
// requests: { regularisations: [{ date, status: 'APPROVED' | 'PENDING', missing, claimedIn, claimedOut }], permissions: [{ date, status, minutes, permittedFrom, permittedTo }] } -
// the missed-punch requests and one-hour permissions of the month: an APPROVED regularisation of an absent / missed-punch day makes it MPP, an APPROVED permission
// excuses leaving in the last hour (OHP); a PENDING one is only noted and (for a regularisation) keeps the day from being unauthorised.
export function buildRows({ days, rosterDays, holidays, punches, rules, nowMs, outsideDays = [], leaveDays = [], requests = {} }) {
  const roster = new Map(rosterDays.map((d) => [d.date, d]));
  const holiday = new Map(holidays.map((h) => [h.date, h.name]));
  const instants = punches.map((p) => p.punchedAtMs);
  const plans = new Map(days.map((date) => [date, planFor(roster.get(date), holiday.get(date))]));
  const approved = new Map(leaveDays.filter((l) => l.status === "APPROVED").map((l) => [l.date, leaveOf(l)]));
  const waiting = new Set(leaveDays.filter((l) => l.status === "PENDING").map((l) => l.date));
  const regularisationOf = new Map((requests.regularisations ?? []).map((r) => [r.date, r]));
  const permissionOf = new Map((requests.permissions ?? []).map((p) => [p.date, p]));
  const todayIst = istParts(nowMs).date;
  const { days: results, summary } = deriveMonth({
    days: days.map((date) => ({ date, plan: plans.get(date), punches: instants, leave: approved.get(date) ?? null, waitingLeave: waiting.has(date), regularisation: regularisationOf.get(date) ?? null, permission: permissionOf.get(date) ?? null })),
    rules,
    nowMs,
  });

  const rows = results.map((result) => {
    const plan = plans.get(result.date);
    const weekday = weekdayOf(result.date);
    const calendarDay = { date: result.date, weekday, holiday: holiday.get(result.date) ?? null };
    const shown = punches
      .filter((p) => istParts(p.punchedAtMs).date === result.date || p.punchedAtMs === result.inMs || p.punchedAtMs === result.outMs)
      .map((p) => ({ timeText: clockCell(p.punchedAtMs, result.date), deviceText: deviceText(p) }));
    const shiftTimesOfDay = plan.kind === "WORK" ? shiftTimes(result.date, plan) : null;
    return {
      date: result.date,
      weekday,
      tone: dayTone(calendarDay),
      weekOffLabel: weekOffLabel(calendarDay),
      holiday: calendarDay.holiday,
      planKind: plan.kind,
      planText: planText(plan),
      shiftInText: shiftTimesOfDay ? clockCell(shiftTimesOfDay.startMs, result.date) : "—",
      shiftOutText: shiftTimesOfDay ? clockCell(shiftTimesOfDay.endMs, result.date) : "—",
      inText: clockCell(result.inMs, result.date),
      outText: clockCell(result.outMs, result.date),
      workedText: workedText(result.workedMinutes),
      status: result.status,
      statusLabel: statusLabelOf(result),
      statusCode: statusCodeOf(result.status, { planKind: plan.kind, missedPunchTreatment: rules.missedPunchTreatment, unauthorised: result.unauthorised, leaveCode: result.leaveCode, permissionUsed: result.permissionUsed }),
      leave: result.leaveTenths ? { name: result.leaveName, code: result.leaveCode, tenths: result.leaveTenths } : null,
      waitingLeave: result.waitingLeave,
      regularisation: regularisationOf.get(result.date) ?? null,
      waitingRegularisation: result.waitingRegularisation,
      // the last day a missed-punch request can still be sent for this day (null when the day cannot be regularised, already has a request, or its time has passed)
      regulariseUntil: regulariseUntilOf(result, rules, todayIst),
      permission: permissionOf.get(result.date) ?? null,
      permissionUsed: result.permissionUsed,
      // a working day that is today or later with no leave and no permission yet: a one-hour permission may be asked for
      oneHourOpen: plan.kind === "WORK" && result.date >= todayIst && !permissionOf.has(result.date) && !result.leaveTenths && !result.waitingLeave,
      unauthorised: result.unauthorised,
      codeLabel: result.leaveTenths && result.leaveCode && !HR_CODE_LABEL[result.leaveCode] ? result.leaveName : null, // the legend explains a code HR's list does not know by the leave type's name
      lateWithoutReason: result.lateWithoutReason,
      earlyGoing: result.earlyGoing,
      graceUsed: result.graceUsed,
      sentence: explainDay(result, rules, { graceUsedBefore: result.graceUsedBefore }),
      lateMinutes: result.lateMinutes,
      earlyMinutes: result.earlyMinutes,
      deductionDays: result.deductionDays,
      punches: shown,
    };
  });
  for (const outside of outsideDays) rows.push(outsideRow(outside, holiday));
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { rows, summary: { ...summary, leaveDays: (summary.leaveTenths / 10).toFixed(1), graceMonthLimit: rules.lateGraceMonthMinutes, graceDayLimit: rules.lateGraceDayMinutes } };
}

// The last day a missed-punch request can still be sent for the day, or null when none can be: the same deadline the server checks (the earlier of the shift date + the
// "regularise within" days and the 1st of the next month), so the button is not offered for a day the server would refuse.
function regulariseUntilOf(result, rules, todayIst) {
  if (!canAskRegularisation(result)) return null;
  const deadline = regulariseDeadline(result.date, rules.regularizeWithinDays ?? 2);
  return todayIst <= deadline ? deadline : null;
}

// Whether a missed-punch request may still be made for this day: it reads absent or missed punch, no leave application and no request is waiting.
const canAskRegularisation = (result) =>
  (result.status === DAY_STATUS.ABSENT || result.status === DAY_STATUS.MISSED_PUNCH) && !result.waitingLeave && !result.waitingRegularisation && !result.regularisation;

// A day outside the employment: nothing is planned or counted, the row only says why (NJ before joining, RD after leaving).
function outsideRow({ date, status }, holiday) {
  const weekday = weekdayOf(date);
  const calendarDay = { date, weekday, holiday: holiday.get(date) ?? null };
  const label = STATUS_LABEL[status];
  return {
    date,
    weekday,
    tone: dayTone(calendarDay),
    weekOffLabel: weekOffLabel(calendarDay),
    holiday: calendarDay.holiday,
    planKind: "NONE",
    planText: label,
    shiftInText: "—",
    shiftOutText: "—",
    inText: "—",
    outText: "—",
    workedText: "—",
    status,
    statusLabel: label,
    statusCode: statusCodeOf(status),
    leave: null,
    waitingLeave: false,
    regularisation: null,
    waitingRegularisation: false,
    regulariseUntil: null,
    permission: null,
    permissionUsed: false,
    oneHourOpen: false,
    unauthorised: false,
    codeLabel: null,
    lateWithoutReason: false,
    earlyGoing: false,
    graceUsed: 0,
    sentence: status === DAY_STATUS.NOT_JOINED ? "Not joined yet." : "No longer employed.",
    lateMinutes: 0,
    earlyMinutes: 0,
    deductionDays: 0,
    punches: [],
  };
}

// For tests and the page: the statuses that mean a person came to work.
export const WORKED_STATUSES = Object.freeze([DAY_STATUS.PRESENT, DAY_STATUS.PRESENT_LATE_GRACE, DAY_STATUS.LATE_NO_REASON, DAY_STATUS.EARLY_GOING, DAY_STATUS.LATE_AND_EARLY]);
