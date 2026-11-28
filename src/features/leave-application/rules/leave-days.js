import { addDays } from "@/features/leave-balance/rules/dates";
import { DAY_KINDS } from "@/features/leave-application/constants/leave-application-constants";

// Counting the days of a leave application: pure (no database, no clock). Dates are "YYYY-MM-DD" text, days are integer TENTHS (10 = a day, 5 = half).

const MS_DAY = 86_400_000;
const msOf = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};

// Whole calendar days from a to b (negative when b is before a).
export const daysBetween = (a, b) => Math.round((msOf(b) - msOf(a)) / MS_DAY);

// Every date from `from` to `to`, inclusive.
export function datesBetween(from, to) {
  const out = [];
  for (let d = from, n = 0; d <= to && n < 800; d = addDays(d, 1), n += 1) out.push(d);
  return out;
}

// Is the date a day off for the employee: a holiday of their institution, or a weekly off / other off of the published roster. A date with no roster entry
// is a working day (it is counted as leave and flagged "not rostered").
export function isOffDay(date, holidays, roster) {
  if (holidays.has(date)) return true;
  const kind = roster.get(date);
  return kind === "WEEKLY_OFF" || kind === "OTHER_OFF";
}

// One row per calendar day of the range:
//   { date, kind: HOLIDAY | WEEKLY_OFF | OFF | LEAVE | HALF_LEAVE, tenths: 10 | 5 | 0, unrostered, holidayId, holidayName }
// holidays: Map date -> { id, name }; roster: Map date -> "WORK" | "WEEKLY_OFF" | "OTHER_OFF" (published entries only).
// A session other than FULL counts only on a one-day range, on a working day (half a day); a half day on a holiday or off day is zero leave.
export function classifyDays({ from, to, session = "FULL", holidays, roster }) {
  const halfDay = from === to && session !== "FULL";
  return datesBetween(from, to).map((date) => {
    const holiday = holidays.get(date);
    if (holiday) return { date, kind: DAY_KINDS.HOLIDAY, tenths: 0, unrostered: false, holidayId: holiday.id ?? null, holidayName: holiday.name ?? null };
    const shift = roster.get(date);
    if (shift === "WEEKLY_OFF") return { date, kind: DAY_KINDS.WEEKLY_OFF, tenths: 0, unrostered: false, holidayId: null, holidayName: null };
    if (shift === "OTHER_OFF") return { date, kind: DAY_KINDS.OFF, tenths: 0, unrostered: false, holidayId: null, holidayName: null };
    return { date, kind: halfDay ? DAY_KINDS.HALF_LEAVE : DAY_KINDS.LEAVE, tenths: halfDay ? 5 : 10, unrostered: shift === undefined, holidayId: null, holidayName: null };
  });
}

export const isLeaveDay = (day) => day.kind === DAY_KINDS.LEAVE || day.kind === DAY_KINDS.HALF_LEAVE;
export const sumTenths = (days) => days.reduce((total, day) => total + day.tenths, 0);
