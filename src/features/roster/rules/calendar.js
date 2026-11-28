// Pure calendar helpers for the duty roster. Dates are "YYYY-MM-DD" text, months are the 1st of the month ("YYYY-MM-01").
// The maths runs in UTC so the machine's time zone can never shift a day. No I/O, no clock.
import { addDays, addMonths, compareIso } from "@/features/leave-balance/rules/dates";

export const monthOf = (iso) => `${iso.slice(0, 7)}-01`;

// The last day of the month that `monthIso` (any date in it) belongs to.
export const monthEnd = (monthIso) => addDays(addMonths(monthOf(monthIso), 1), -1);

export const previousMonthStart = (monthIso) => addMonths(monthOf(monthIso), -1);

// Every day from `from` to `to`, both included; [] when `to` is before `from`.
export function datesBetween(from, to) {
  const days = [];
  for (let day = from; compareIso(day, to) <= 0; day = addDays(day, 1)) days.push(day);
  return days;
}

// The months a date range touches, ascending, each as its 1st.
export function monthsTouched(from, to) {
  const months = [];
  for (let month = monthOf(from); compareIso(month, to) <= 0; month = addMonths(month, 1)) months.push(month);
  return months;
}

// 0 = Sunday ... 6 = Saturday.
export function weekdayOf(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
