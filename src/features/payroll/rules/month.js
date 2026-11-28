// Month rules of payroll generation. Pure: no I/O, no clock (the caller passes the current month).
import { monthBounds } from "@/features/attendance/rules/month-view";

// 'YYYY-MM' -> { month, first, last, days } or null when the text is not a month.
export const monthBoundsOf = (month) => monthBounds(month);

// A month can be run only after it has ended: the current month and future months are refused. Both are 'YYYY-MM' (compare as text).
export function isRunnableMonth(month, currentMonth) {
  if (!monthBounds(month) || !monthBounds(currentMonth)) return false;
  return month < currentMonth;
}

// The `count` months that have ended before `currentMonth` ('YYYY-MM'), newest first: what the Payroll generation screen offers. [] for a bad month.
export function endedMonths(currentMonth, count = 24) {
  if (!monthBounds(currentMonth)) return [];
  let year = Number(currentMonth.slice(0, 4));
  let month = Number(currentMonth.slice(5, 7));
  const months = [];
  for (let i = 0; i < count; i += 1) {
    month -= 1;
    if (month === 0) {
      month = 12;
      year -= 1;
    }
    months.push(`${year}-${String(month).padStart(2, "0")}`);
  }
  return months;
}

const MONTH_LABEL = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });

// 'YYYY-MM' -> "March 2026" (display only); the text itself when it is not a month.
export function monthLabel(month) {
  if (!monthBounds(month)) return String(month ?? "");
  return MONTH_LABEL.format(new Date(`${month}-01T00:00:00Z`));
}
