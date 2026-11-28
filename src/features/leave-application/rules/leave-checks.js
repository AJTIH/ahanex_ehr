import { addDays } from "@/features/leave-balance/rules/dates";
import { BALANCE_MODES, FLAG_ORDER, LEAVE_FLAGS, MAX_RANGE_DAYS } from "@/features/leave-application/constants/leave-application-constants";
import { classifyDays, datesBetween, daysBetween, isLeaveDay, isOffDay, sumTenths } from "@/features/leave-application/rules/leave-days";

// The policy checks of a leave application (HR Policy - TMC Draft 2, pp. 30-35), pure: no database, no clock (`today` and `nowIso` are passed in).
// Every number comes from `settings` / the entitlement rule; no leave type is matched by name (the casual / annual / leave-without-pay / sick ids come in
// through `codes`). Days are integer TENTHS. See doc/plan/design-hrm-leave-requests-and-approval.md and plan-hrm-leave-requests-lr1.md Task 4.

const pad = (n) => String(n).padStart(2, "0");
const fmt = (tenths) => (tenths / 10).toFixed(1);
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function firstOfNextMonth(iso) {
  const [y, m] = iso.split("-").map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${pad(m + 1)}-01`;
}

// The moment a month's attendance locks: `lockDay` of the NEXT month at `lockTime` (HH:MM), campus time (Asia/Kolkata, +05:30). Milliseconds since the epoch.
export function lockInstant(date, lockDay, lockTime) {
  const [y, m] = firstOfNextMonth(date).split("-");
  return Date.parse(`${y}-${m}-${pad(lockDay)}T${lockTime}:00+05:30`);
}

export const monthName = (date) => `${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;

// The leave days of the application and the applications joined to it only by days off (holidays, weekly offs, offs): the "stretch" the policy limits.
function stretchTenths({ from, to, leaveTenths, adjoining, holidays, roster }) {
  const pool = adjoining.filter((a) => !a.exempt);
  const used = new Set();
  const gapIsOff = (a, b) => {
    let steps = 0;
    for (let d = addDays(a, 1); d < b && steps < 60; d = addDays(d, 1), steps += 1) if (!isOffDay(d, holidays, roster)) return false;
    return true;
  };
  let lo = from;
  let hi = to;
  let total = leaveTenths;
  let changed = true;
  while (changed) {
    changed = false;
    pool.forEach((a, i) => {
      if (used.has(i)) return;
      if (a.to < lo && gapIsOff(a.to, lo)) {
        used.add(i);
        lo = a.from;
        total += a.tenths;
        changed = true;
      } else if (a.from > hi && gapIsOff(hi, a.from)) {
        used.add(i);
        hi = a.to;
        total += a.tenths;
        changed = true;
      }
    });
  }
  return total;
}

// Does any `windowDays`-day window that contains a day of this application hold more than `windowMax` days of leave (existing leave plus this one)?
function overWindow({ leaveDays, rows, windowDays, windowMax }) {
  const byDate = new Map();
  for (const r of rows) byDate.set(r.date, (byDate.get(r.date) ?? 0) + r.tenths);
  const mine = leaveDays.map((d) => d.date);
  for (const d of leaveDays) byDate.set(d.date, (byDate.get(d.date) ?? 0) + d.tenths);
  if (mine.length === 0) return false;
  for (let s = addDays(mine[0], -(windowDays - 1)); s <= mine[mine.length - 1]; s = addDays(s, 1)) {
    const e = addDays(s, windowDays - 1);
    if (!mine.some((d) => d >= s && d <= e)) continue;
    let sum = 0;
    for (let d = s; d <= e; d = addDays(d, 1)) sum += byDate.get(d) ?? 0;
    if (sum > windowMax * 10) return true;
  }
  return false;
}

// input = { today, nowIso, from, to, session, type, rule, person, holidays, roster, existing, codes, settings } (see the plan, Task 4)
// -> { errors: [{ code, message }], days, leaveDays, perType: Map typeId -> tenths, conversion, flags, needsDirector, run }
export function planLeave(input) {
  const { today, nowIso, from, to, session = "FULL", type, rule, person, holidays, roster, existing, codes, settings } = input;
  const errors = [];
  const fail = (code, message) => errors.push({ code, message });
  const empty = { errors, days: [], leaveDays: 0, perType: new Map(), conversion: null, flags: [], needsDirector: false, run: 0 };

  // 1. The dates.
  if (to < from) fail("BAD_DATES", "The end date cannot be before the start date.");
  else if (daysBetween(from, to) + 1 > MAX_RANGE_DAYS) fail("BAD_DATES", "A leave can cover at most one year.");
  if (errors.length > 0) return empty;

  // 2. May this person take this type at all.
  if (!type.isActive) fail("TYPE_INACTIVE", "This leave type is not in use.");
  if (!rule) fail("NOT_ALLOWED", "This leave type is not allowed for your employment category.");
  else if (person.serviceMonths < rule.minServiceMonths) fail("MIN_SERVICE", `This leave needs ${rule.minServiceMonths} months of service.`);
  if (type.genderRestriction && type.genderRestriction !== "ANY") {
    if (person.gender !== "MALE" && person.gender !== "FEMALE") fail("GENDER", "Gender is not recorded on the profile - ask HR.");
    else if (person.gender !== type.genderRestriction) fail("GENDER", "This leave type is not available to you.");
  }
  if (type.doctorsOnly && !person.isDoctor) fail("DOCTORS_ONLY", "Only doctors can take this leave.");

  // 3. The days: holidays and days off are not leave; a half day only on a one-day application of a type that allows it.
  if (session !== "FULL") {
    if (from !== to) fail("HALF_DAY", "A half day can only be applied for on a single day.");
    else if (!type.halfDayAllowed) fail("HALF_DAY", "This leave type does not allow half days.");
  }
  // A leave type given per occasion (maternity) counts EVERY calendar day: the holidays and weekly offs inside it are part of the leave (owner, 2026-11-25).
  const everyDayCounts = rule?.creditMode === "PER_OCCASION";
  const days = classifyDays({
    from,
    to,
    session: from === to ? session : "FULL",
    holidays: everyDayCounts ? new Map() : holidays,
    roster: everyDayCounts ? new Map(datesBetween(from, to).map((d) => [d, "WORK"])) : roster,
  });
  const leaveDays = days.filter(isLeaveDay);
  const leaveTenths = sumTenths(leaveDays);
  const clash = leaveDays.find((d) => existing.liveDates.has(d.date));
  if (clash) fail("OVERLAP", `You already have leave applied for on ${clash.date}.`);
  if (leaveTenths === 0) fail("NO_LEAVE_DAYS", "The dates you chose are holidays or days off, so there is no leave to take.");

  // 4. The stretch and the limits (types marked exempt are neither counted nor limited).
  const exempt = Boolean(type.exemptFromDayLimits);
  const run = exempt ? 0 : stretchTenths({ from, to, leaveTenths, adjoining: existing.adjoining, holidays, roster });
  if (settings.maxConsecutiveEnabled && !exempt && run > settings.maxConsecutive * 10) {
    fail("MAX_CONSECUTIVE", `A leave can be at most ${settings.maxConsecutive} days in one stretch; with the days next to it yours is ${fmt(run)}.`);
  }

  // 5. Flags for the approvers.
  const flags = new Set();
  if (type.requiresDirector) flags.add(LEAVE_FLAGS.DIRECTOR_TYPE);
  if (settings.directorEnabled && !exempt && run > settings.directorAbove * 10) flags.add(LEAVE_FLAGS.OVER_DIRECTOR_DAYS);
  if (settings.windowEnabled && !exempt && overWindow({ leaveDays, rows: existing.windowRows, windowDays: settings.windowDays, windowMax: settings.windowMax })) flags.add(LEAVE_FLAGS.OVER_WINDOW);
  if (leaveDays.some((d) => d.unrostered)) flags.add(LEAVE_FLAGS.ROSTER_MISSING);
  if (from < today) {
    flags.add(LEAVE_FLAGS.PROVISIONAL);
    const deadline = [addDays(to, 2), firstOfNextMonth(to)].sort()[0]; // within a day of resuming, or by the 1st of the next month, whichever is earlier
    if (today > deadline) flags.add(LEAVE_FLAGS.LATE);
  }
  if (type.id === codes.sick && existing.lastSickDate && daysBetween(existing.lastSickDate, from) <= 30) flags.add(LEAVE_FLAGS.CERTIFICATE_REQUIRED);

  // 6. A month whose attendance is locked takes no more leave.
  const nowMs = Date.parse(nowIso);
  const lockedMonth = leaveDays.map((d) => d.date).find((date) => nowMs >= lockInstant(date, settings.lockDay, settings.lockTime));
  if (lockedMonth) fail("AFTER_LOCK", `Attendance for ${monthName(lockedMonth)} is locked, so leave cannot be applied for it now.`);

  // 7. Balances. Pending applications reserve days; casual leave converts to annual leave while annual balance exists (policy p. 31-32).
  const available = (typeId) => (typeId == null ? 0 : (existing.balanceByType.get(typeId) ?? 0) - (existing.pendingByType.get(typeId) ?? 0));
  let conversion = null;
  const typeOfDay = new Map(leaveDays.map((d) => [d.date, type.id]));
  if (type.id === codes.casual && codes.annual != null && leaveTenths > 0) {
    const annualAvailable = Math.max(0, available(codes.annual));
    const dayBefore = addDays(from, -1);
    const dayAfter = addDays(to, 1);
    const touchesOff = (d) => isOffDay(d, holidays, roster) || existing.liveDates.has(d);
    const combined = leaveTenths > 10 || days.some((d) => !isLeaveDay(d)) || touchesOff(dayBefore) || touchesOff(dayAfter);
    if (annualAvailable > 0 && combined) {
      let remaining = annualAvailable;
      let converted = 0;
      for (const day of leaveDays) {
        if (day.tenths <= remaining) {
          typeOfDay.set(day.date, codes.annual);
          remaining -= day.tenths;
          converted += day.tenths;
        }
      }
      if (converted > 0) conversion = { fromTypeId: codes.casual, toTypeId: codes.annual, tenths: converted };
    }
  }
  const dayRows = days.map((d) => ({ ...d, leaveTypeId: isLeaveDay(d) ? typeOfDay.get(d.date) : null }));
  const perType = new Map();
  for (const d of dayRows) if (d.leaveTypeId != null) perType.set(d.leaveTypeId, (perType.get(d.leaveTypeId) ?? 0) + d.tenths);

  if (type.id === codes.lwp && (available(codes.casual) > 0 || available(codes.annual) > 0)) {
    fail("LWP_FIRST", "Leave without pay can only be taken after your casual and annual leave are used up.");
  }
  if (rule) {
    const needed = perType.get(type.id) ?? 0;
    const checked = BALANCE_MODES.has(rule.creditMode) || (rule.creditMode === "NONE" && existing.hasLedgerByType.has(type.id));
    if (checked && needed > available(type.id)) {
      fail("BALANCE", `You have ${fmt(Math.max(0, available(type.id)))} days of ${type.code} left; this leave needs ${fmt(needed)}.`);
    }
    if (rule.creditMode === "PER_OCCASION" && leaveTenths > Math.round(rule.daysPerYear * 10)) {
      fail("OCCASION_MAX", `This leave can be at most ${rule.daysPerYear} days at a time.`);
    }
  }

  const orderedFlags = FLAG_ORDER.filter((f) => flags.has(f));
  const needsDirector = flags.has(LEAVE_FLAGS.OVER_DIRECTOR_DAYS) || flags.has(LEAVE_FLAGS.DIRECTOR_TYPE) || flags.has(LEAVE_FLAGS.LATE);
  return { errors, days: dayRows, leaveDays: leaveTenths, perType, conversion, flags: orderedFlags, needsDirector, run };
}
