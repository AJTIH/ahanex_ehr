// The attendance day-status engine, pure: what a day's punches mean against the duty plan and the attendance rules (the late-coming / early-going
// policy). No I/O; the only clock is the `nowMs` argument. Every instant is a UTC epoch in milliseconds; a duty day's shift times are India local time
// (UTC+05:30, no daylight saving). The master's worked examples and the My attendance screen both call this, so they can never disagree.
//
// Policy semantics (HR Policy - TMC Draft 2, "Late arrivals & early goings", "Attendance punching"):
//   - a late arrival is within grace unless it is MORE than the day limit, or the month's grace used so far plus this late is MORE than the month limit;
//     then it is "late without valid reason" (a half-day deduction per instance when the rule says so) and it does NOT use up grace;
//   - leaving before the shift end by more than the tolerance (0) is an early going (a half-day deduction per instance);
//   - one punch only is a missed punch; punches are paired BY TIME (the device's in / out state is not reliable), after punches that follow each
//     other within the double-tap gap are joined into one cluster: IN = earliest of the first cluster, OUT = latest of the last cluster.
import { DAY_STATUS, MISSED_TREATMENT, PENALTY } from "@/features/attendance/constants/attendance-rule-constants";
import { isUnauthorised } from "@/features/attendance/rules/unauthorised";

const MINUTE = 60_000;
const DAY = 86_400_000;
const IST_OFFSET_MS = 330 * MINUTE;

// The India-local clock time "HH:MM" on `date` ('YYYY-MM-DD'), plus `dayOffset` days.
export function clockOn(date, time, dayOffset = 0) {
  const [y, m, d] = date.split("-").map(Number);
  const [hours, minutes] = String(time).slice(0, 5).split(":").map(Number);
  return Date.UTC(y, m - 1, d + dayOffset, hours, minutes) - IST_OFFSET_MS;
}

// The shift's start and end; the end is on the next day for a shift that crosses midnight (or ends at or before its start).
export function shiftTimes(date, shift) {
  const startMs = clockOn(date, shift.startTime);
  const sameDayEnd = clockOn(date, shift.endTime);
  const endMs = shift.crossesMidnight || sameDayEnd <= startMs ? clockOn(date, shift.endTime, 1) : sameDayEnd;
  return { startMs, endMs };
}

// Punches (ms) joined into clusters: a punch joins the previous cluster when it is at most `gapMinutes` after the previous PUNCH.
export function clusterPunches(punchMs, gapMinutes) {
  const gap = Math.max(0, Number(gapMinutes) || 0) * MINUTE;
  const clusters = [];
  for (const at of [...punchMs].sort((a, b) => a - b)) {
    const last = clusters[clusters.length - 1];
    if (last && at - last.lastMs <= gap) {
      last.lastMs = at;
      last.count += 1;
    } else clusters.push({ firstMs: at, lastMs: at, count: 1 });
  }
  return clusters;
}

const blank = (status, extra = {}) => ({
  status,
  inMs: null,
  outMs: null,
  workedMinutes: 0,
  lateMinutes: 0,
  earlyMinutes: 0,
  graceUsed: 0,
  lateWithoutReason: false,
  lateReason: null,
  earlyGoing: false,
  deductionDays: 0,
  punchCount: 0,
  clusterCount: 0,
  searchToMs: null,
  leaveCode: null,
  leaveName: null,
  leaveTenths: 0,
  permissionUsed: false,
  ...extra,
});

// The search window of a duty day: the shift's own punch windows when it has them, else the rule's minutes before the start and after the end.
function searchWindow(date, shift, startMs, endMs, rules) {
  let from = startMs - (Number(rules.windowBeforeMinutes) || 0) * MINUTE;
  let to = endMs + (Number(rules.windowAfterMinutes) || 0) * MINUTE;
  if (shift.inWindowStart) {
    from = clockOn(date, shift.inWindowStart);
    while (from > startMs) from -= DAY; // the latest such clock at or before the start
  }
  if (shift.outWindowEnd) {
    to = clockOn(date, shift.outWindowEnd);
    while (to < endMs) to += DAY; // the earliest such clock at or after the end
  }
  return { from, to };
}

function offDay(status, dayPunches) {
  const sorted = [...dayPunches].sort((a, b) => a - b);
  return blank(dayPunches.length > 0 ? DAY_STATUS.WORKED_ON_OFF : status, {
    inMs: sorted[0] ?? null,
    outMs: sorted.length > 1 ? sorted[sorted.length - 1] : null,
    punchCount: dayPunches.length,
  });
}

// Half a day of approved leave on a day with no shift (not rostered, a week off, a holiday): any punch means the other half was worked; no punch once the day is
// over means the half day was not worked either.
function halfLeaveWithoutShift({ dayStart, dayPunches, nowMs, leave }) {
  const sorted = [...dayPunches].sort((a, b) => a - b);
  const base = { inMs: sorted[0] ?? null, outMs: sorted.length > 1 ? sorted[sorted.length - 1] : null, punchCount: dayPunches.length, leaveName: leave.name, leaveTenths: 5 };
  if (sorted.length > 0) return blank(DAY_STATUS.HALF_LEAVE, { ...base, leaveCode: leave.halfCode, workedMinutes: sorted.length > 1 ? Math.floor((sorted[sorted.length - 1] - sorted[0]) / MINUTE) : 0 });
  if (nowMs >= dayStart + DAY) return blank(DAY_STATUS.HALF_LEAVE_NO_PUNCH, { ...base, leaveCode: leave.halfNoPunchCode });
  return blank(DAY_STATUS.IN_PROGRESS, base);
}

// One day. `plan`: { kind: 'WORK', startTime, endTime, crossesMidnight?, inWindowStart?, inWindowEnd?, outWindowStart?, outWindowEnd? } |
// { kind: 'WEEKLY_OFF' | 'OTHER_OFF' | 'HOLIDAY' | 'NONE' }. `punches`: the employee's punch instants (ms), already without devices that do not count and
// without bad clocks. `graceUsedBefore`: the month's grace minutes used on earlier days.
// `permission`: null | { minutes } - an APPROVED one-hour permission: the day's end for early going is the shift end minus `minutes`. It only matters with an in punch and
// an out punch; with no in punch (the person had not reported) it changes nothing.
function deriveDayCore({ date, plan, punches = [], rules, graceUsedBefore = 0, nowMs, cutoffMs, leave = null, permission = null }) {
  const dayStart = clockOn(date, "00:00");
  if (nowMs < dayStart) return blank(DAY_STATUS.FUTURE);
  const dayPunches = punches.filter((at) => at >= dayStart && at < dayStart + DAY);
  const halfLeave = leave && leave.tenths === 5 ? leave : null;
  if (halfLeave && plan.kind !== "WORK") return halfLeaveWithoutShift({ dayStart, dayPunches, nowMs, leave: halfLeave });

  if (plan.kind === "NONE") {
    const result = offDay(DAY_STATUS.NOT_ROSTERED, dayPunches);
    return { ...result, status: DAY_STATUS.NOT_ROSTERED };
  }
  if (plan.kind === "WEEKLY_OFF") return offDay(DAY_STATUS.WEEK_OFF, dayPunches);
  if (plan.kind === "OTHER_OFF") return offDay(DAY_STATUS.OTHER_OFF, dayPunches);
  if (plan.kind === "HOLIDAY") return offDay(DAY_STATUS.HOLIDAY, dayPunches);

  const { startMs, endMs } = shiftTimes(date, plan);
  const full = searchWindow(date, plan, startMs, endMs, rules);
  // cutoffMs (set by deriveMonth when the next day also has a shift) ends this day's window early, so the next shift's arrival is not read as this shift's out.
  const window = { from: full.from, to: cutoffMs === undefined ? full.to : Math.min(full.to, cutoffMs) };
  const candidates = punches.filter((at) => at >= window.from && at <= window.to);
  const clusters = clusterPunches(candidates, rules.doubleTapMinutes);
  const counts = { punchCount: candidates.length, clusterCount: clusters.length, searchToMs: full.to };
  const lateOf = (inMs) => Math.max(0, Math.floor((inMs - startMs) / MINUTE));

  // Half a day of approved leave on a work day: the person is expected only for the other half, so nothing is late or early and nothing is deducted. Punches
  // once the shift has ended (or the window has closed) = the other half was worked; no punch once the window has closed = no punch for it.
  if (halfLeave) {
    const closed = nowMs > window.to;
    const leaveExtra = { ...counts, leaveName: halfLeave.name, leaveTenths: 5 };
    if (clusters.length > 0 && (closed || nowMs >= endMs)) {
      const first = clusters[0].firstMs;
      const last = clusters[clusters.length - 1].lastMs;
      return blank(DAY_STATUS.HALF_LEAVE, { ...leaveExtra, leaveCode: halfLeave.halfCode, inMs: first, outMs: clusters.length > 1 ? last : null, workedMinutes: clusters.length > 1 ? Math.floor((last - first) / MINUTE) : 0 });
    }
    if (clusters.length === 0 && closed) return blank(DAY_STATUS.HALF_LEAVE_NO_PUNCH, { ...leaveExtra, leaveCode: halfLeave.halfNoPunchCode });
    return blank(clusters.length === 0 && nowMs < startMs ? DAY_STATUS.FUTURE : DAY_STATUS.IN_PROGRESS, leaveExtra);
  }

  if (clusters.length === 0) {
    if (nowMs < startMs) return blank(DAY_STATUS.FUTURE, counts);
    return blank(nowMs <= window.to ? DAY_STATUS.IN_PROGRESS : DAY_STATUS.ABSENT, counts);
  }
  const inMs = clusters[0].firstMs;
  if (clusters.length === 1) {
    return blank(nowMs <= window.to ? DAY_STATUS.IN_PROGRESS : DAY_STATUS.MISSED_PUNCH, { ...counts, inMs, lateMinutes: lateOf(inMs) });
  }
  const outMs = clusters[clusters.length - 1].lastMs;
  if (nowMs < endMs) return blank(DAY_STATUS.IN_PROGRESS, { ...counts, inMs, lateMinutes: lateOf(inMs) }); // the shift has not ended: more punches may follow

  const lateMinutes = lateOf(inMs);
  let graceUsed = 0;
  let lateReason = null;
  if (lateMinutes > 0) {
    const overDay = lateMinutes > rules.lateGraceDayMinutes;
    const overMonth = graceUsedBefore + lateMinutes > rules.lateGraceMonthMinutes;
    if (overDay || overMonth) lateReason = overDay && overMonth ? "BOTH" : overDay ? "DAY" : "MONTH";
    else graceUsed = lateMinutes;
  }
  const lateWithoutReason = lateReason !== null;
  const permittedEndMs = permission ? endMs - (Number(permission.minutes) || 0) * MINUTE : endMs; // leaving in the permitted hour is not early going
  const earlyMinutes = Math.max(0, Math.floor((permittedEndMs - outMs) / MINUTE));
  const earlyGoing = earlyMinutes > rules.earlyToleranceMinutes;
  const permissionUsed = Boolean(permission) && outMs < endMs; // the person left before the shift end, inside the permitted hour or earlier

  const status = lateWithoutReason && earlyGoing ? DAY_STATUS.LATE_AND_EARLY : lateWithoutReason ? DAY_STATUS.LATE_NO_REASON : earlyGoing ? DAY_STATUS.EARLY_GOING : graceUsed > 0 ? DAY_STATUS.PRESENT_LATE_GRACE : DAY_STATUS.PRESENT;
  const deductionDays = 0.5 * ((lateWithoutReason && rules.latePenalty === PENALTY.HALF_DAY ? 1 : 0) + (earlyGoing && rules.earlyPenalty === PENALTY.HALF_DAY ? 1 : 0));
  return blank(status, { ...counts, inMs, outMs, workedMinutes: Math.floor((outMs - inMs) / MINUTE), lateMinutes, earlyMinutes, graceUsed, lateWithoutReason, lateReason, earlyGoing, deductionDays, permissionUsed });
}

// The India calendar date of an instant.
const istDateOf = (ms) => new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);

// One day, with approved leave and the unauthorised-absence rule on top of the punches:
//   leave: null | { tenths: 10 | 5, name, code, halfCode, halfNoPunchCode } - the APPROVED leave of the day (codes already resolved). A full day wins over the duty plan
//          and the punches (the punches are still returned). Half a day is described above (deriveDayCore).
//   waitingLeave: a leave application for the day is waiting for approval: the day keeps its normal status and is never unauthorised.
// An Absent day (and a Missed punch treated as an absence) is `unauthorised` once the time to put it right has passed (unauthorised.js). `markUnauthorised: false`
// switches that off (the Attendance rules master's worked examples are about the late / early / missed-punch numbers and always read at a later date).
// The result also carries leaveCode / leaveName / leaveTenths, waitingLeave and unauthorised.
//   regularisation: null | { status: 'APPROVED' | 'PENDING', missing, claimedIn, claimedOut } - the day's missed-punch request. APPROVED on a day that reads absent or
//          missed punch makes it REGULARISED (counts as present, no deduction, never unauthorised); PENDING keeps the day as it reads and, like a waiting leave,
//          stops it being unauthorised (`waitingRegularisation`). On any other day it changes nothing.
//   permission: null | { status: 'APPROVED' | 'PENDING', minutes, permittedFrom, permittedTo } - the day's one-hour permission; only an APPROVED one is applied (deriveDayCore).
export function deriveDay(input) {
  const { date, leave = null, waitingLeave = false, rules, nowMs, punches = [], markUnauthorised = true, regularisation = null, permission = null } = input;
  if (leave && leave.tenths === 10) {
    const dayStart = clockOn(date, "00:00");
    const dayPunches = punches.filter((at) => at >= dayStart && at < dayStart + DAY).sort((a, b) => a - b);
    return {
      ...blank(DAY_STATUS.ON_LEAVE, {
        inMs: dayPunches[0] ?? null,
        outMs: dayPunches.length > 1 ? dayPunches[dayPunches.length - 1] : null,
        punchCount: dayPunches.length,
        leaveCode: leave.code,
        leaveName: leave.name,
        leaveTenths: 10,
      }),
      waitingLeave: false,
      waitingRegularisation: false,
      regularisation: null,
      permission: null,
      unauthorised: false,
    };
  }
  const approvedPermission = permission?.status === "APPROVED" ? permission : null;
  const result = { ...deriveDayCore({ ...input, permission: approvedPermission ? { minutes: approvedPermission.minutes ?? 60 } : null }), permission: approvedPermission };
  const canRegularise = result.status === DAY_STATUS.ABSENT || result.status === DAY_STATUS.MISSED_PUNCH;
  if (regularisation?.status === "APPROVED" && canRegularise) {
    return {
      ...result,
      status: DAY_STATUS.REGULARISED,
      lateMinutes: 0,
      earlyMinutes: 0,
      graceUsed: 0,
      lateWithoutReason: false,
      lateReason: null,
      earlyGoing: false,
      deductionDays: 0,
      waitingLeave: false,
      waitingRegularisation: false,
      regularisation,
      unauthorised: false,
    };
  }
  const waitingRegularisation = regularisation?.status === "PENDING" && canRegularise;
  const absence = canRegularise && (result.status === DAY_STATUS.ABSENT || rules.missedPunchTreatment !== MISSED_TREATMENT.FLAG_ONLY);
  const unauthorised = markUnauthorised && absence && isUnauthorised({ date, withinDays: rules.regularizeWithinDays ?? 2, todayIst: istDateOf(nowMs), waitingLeave: Boolean(waitingLeave) || waitingRegularisation });
  return { ...result, waitingLeave: Boolean(waitingLeave), waitingRegularisation, regularisation: waitingRegularisation ? regularisation : null, unauthorised };
}

const CAME_TO_WORK = new Set([DAY_STATUS.PRESENT, DAY_STATUS.PRESENT_LATE_GRACE, DAY_STATUS.LATE_NO_REASON, DAY_STATUS.EARLY_GOING, DAY_STATUS.LATE_AND_EARLY, DAY_STATUS.HALF_LEAVE, DAY_STATUS.REGULARISED]);
const LEAVE_STATUSES = new Set([DAY_STATUS.ON_LEAVE, DAY_STATUS.HALF_LEAVE, DAY_STATUS.HALF_LEAVE_NO_PUNCH]);

// A run of days (normally one month), evaluated in date order: the grace used on earlier days is carried into the next day, and a punch that an earlier day
// already used (the out punch of last night's shift) is not offered to the next day. Each result carries graceUsedBefore. The summary counts the days.
export function deriveMonth({ days, rules, nowMs }) {
  const ordered = [...days].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const summary = { present: 0, lateWithinGrace: 0, lateWithoutReason: 0, earlyGoing: 0, missedPunch: 0, absent: 0, workedOnOff: 0, graceUsed: 0, deductionDays: 0, leaveTenths: 0, unauthorised: 0, missedUnauthorised: 0, regularised: 0, oneHour: 0 };
  const results = [];
  let consumedUntil = -Infinity;
  for (const [index, day] of ordered.entries()) {
    const graceUsedBefore = summary.graceUsed;
    // When the next day also has a shift, this day's search ends halfway between this shift's end and the next shift's start: a punch before that point is this
    // shift's (an out), a punch after it belongs to the next shift (an in).
    const next = ordered[index + 1];
    let cutoffMs;
    if (day.plan.kind === "WORK" && next?.plan.kind === "WORK") {
      cutoffMs = Math.floor((shiftTimes(day.date, day.plan).endMs + shiftTimes(next.date, next.plan).startMs) / 2);
    }
    const result = deriveDay({ date: day.date, plan: day.plan, punches: (day.punches ?? []).filter((at) => at > consumedUntil), rules, graceUsedBefore, nowMs, cutoffMs, leave: day.leave ?? null, waitingLeave: day.waitingLeave ?? false, regularisation: day.regularisation ?? null, permission: day.permission ?? null });
    results.push({ date: day.date, graceUsedBefore, ...result });
    consumedUntil = Math.max(consumedUntil, result.inMs ?? -Infinity, result.outMs ?? -Infinity);
    if (cutoffMs !== undefined && result.searchToMs !== null && cutoffMs < result.searchToMs) consumedUntil = Math.max(consumedUntil, cutoffMs); // the part of this day's window that the next shift took over
    if (CAME_TO_WORK.has(result.status)) summary.present += 1;
    if (result.graceUsed > 0) summary.lateWithinGrace += 1;
    if (result.lateWithoutReason) summary.lateWithoutReason += 1;
    if (result.earlyGoing) summary.earlyGoing += 1;
    if (result.status === DAY_STATUS.MISSED_PUNCH) summary.missedPunch += 1;
    if (result.status === DAY_STATUS.ABSENT) summary.absent += 1;
    if (result.status === DAY_STATUS.WORKED_ON_OFF) summary.workedOnOff += 1;
    if (LEAVE_STATUSES.has(result.status)) summary.leaveTenths += result.leaveTenths;
    if (result.status === DAY_STATUS.REGULARISED) summary.regularised += 1;
    if (result.permissionUsed) summary.oneHour += 1;
    if (result.unauthorised) summary[result.status === DAY_STATUS.ABSENT ? "unauthorised" : "missedUnauthorised"] += 1; // UA absent days apart from UA missed punches
    summary.graceUsed += result.graceUsed;
    summary.deductionDays += result.deductionDays;
  }
  return { days: results, summary };
}
