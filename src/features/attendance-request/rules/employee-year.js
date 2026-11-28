import { addDays, addMonths } from "@/features/leave-balance/rules/dates";

// The employee year of the policy ("twelve months of continuous service", "per employee year"): the 12 months from the joining anniversary. Pure; dates are
// "YYYY-MM-DD" text. The anniversary of a 29 February joining is 28 February in a common year.

// The period of continuous service that contains `date`: { from, to }, both inclusive. It starts on the last joining anniversary on or before `date` and ends the day
// before the next one. A `date` before the joining date is placed in the first year (from the joining date).
export function employeeYear(joinedOn, date) {
  if (date <= joinedOn) return { from: joinedOn, to: addDays(addMonths(joinedOn, 12), -1) };
  let years = Number(date.slice(0, 4)) - Number(joinedOn.slice(0, 4));
  if (addMonths(joinedOn, years * 12) > date) years -= 1;
  return { from: addMonths(joinedOn, years * 12), to: addDays(addMonths(joinedOn, (years + 1) * 12), -1) };
}

export const isWithin = (date, period) => date >= period.from && date <= period.to;
export const sameMonth = (a, b) => a.slice(0, 7) === b.slice(0, 7);

// The requests that count for the limits: the `live` ones (waiting or approved) whose date falls in the employee year, and (separately) in the calendar month of
// `date` - a month can straddle two employee years, and the monthly limit is about the calendar month - plus the one being sent (+1). `live` may therefore hold the
// requests of the year AND of the month. -> { nth, monthNth, period }
export function countFor({ joinedOn, date, live }) {
  const period = employeeYear(joinedOn, date);
  return {
    nth: live.filter((request) => isWithin(request.date, period)).length + 1,
    monthNth: live.filter((request) => sameMonth(request.date, date)).length + 1,
    period,
  };
}
