import { addDays } from "@/features/leave-balance/rules/dates";

// When an absence becomes an UNAUTHORISED absence (code UA), pure: no I/O, no clock (the caller passes today's India date). HR Policy - TMC, "Leave
// application" and "Attendance punching": a leave, or a missed punch, must be applied for / regularised within a day or two, or by the 1st of the next month,
// whichever is earlier. Until then an absence reads A (it can still be put right); after it, UA. Dates are "YYYY-MM-DD" text.

export function firstOfNextMonth(iso) {
  const [y, m] = iso.split("-").map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
}

// The last day on which the absence of `date` can still be put right: the earlier of (the day + `withinDays`) and the 1st of the next month.
export function regulariseDeadline(date, withinDays) {
  return [addDays(date, Math.max(0, Number(withinDays) || 0)), firstOfNextMonth(date)].sort()[0];
}

// Is the absence of `date` unauthorised on `todayIst`? Never while a leave application for that day is waiting for approval (the delay is the approvers', not
// the employee's).
export function isUnauthorised({ date, withinDays, todayIst, waitingLeave = false }) {
  if (waitingLeave) return false;
  return todayIst > regulariseDeadline(date, withinDays);
}
