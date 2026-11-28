// Paid days and loss-of-pay days of payroll generation, from the day rows of the attendance month view (month-view buildRows). Pure: no I/O.
// No day rule is derived here: a day's meaning is its attendance code (statusCode) and its approved leave, exactly as the Attendance sheet's
// "Calc. Days" reads them (attendance/rules/sheet-totals.js, whose code lists are reused). The one difference: whether a day of leave is paid comes
// from the leave type's is_paid flag (the caller passes the codes of the unpaid types), not only from the sheet's fixed LWP / ESI codes.
//
//   paid:         P, LC, ODP, MPP, OHP (worked, including late), WOFF / NOFF / COFF / DOFF (offs), H, HP (holiday, holiday worked), approved PAID leave;
//                 HD / CHD / EGHD (half day loss of pay) pay half; the other half of a half-day leave is paid when the person punched (HALF_LEAVE).
//   loss of pay:  A, UA (absent, unauthorised absence), approved UNPAID leave (LWP, ESI, any type with is_paid = 0), the unpunched half of a half-day
//                 leave (HALF_LEAVE_NO_PUNCH), and the unpaid half of HD / CHD / EGHD.
//   unsettled:    anything else (NR not rostered, MP missed punch only flagged, IP in progress, "-" upcoming, a blank code): not paid, counted as loss of
//                 pay, and reported so the run marks the employee as an exception for HR to look at.
// Work is done in half days (integers) so 0.5 never meets float error.
import { ABSENT_CODES, HALF_LOP_CODES, OFF_CODES, PRESENT_CODES } from "@/features/attendance/rules/sheet-totals";

// The sheet's own unpaid leave codes; always unpaid, whatever the leave type master says.
export const DEFAULT_UNPAID_LEAVE_CODES = Object.freeze(["LWP", "ESI"]);
const PAID_DAY_CODES = new Set([...PRESENT_CODES, ...OFF_CODES, "H", "HP"]);

const unpaidSetOf = (codes) => new Set([...DEFAULT_UNPAID_LEAVE_CODES, ...(codes ?? [])]);

// One day row -> { paid, lop, unsettled } in HALF days (0, 1 or 2 each; paid + lop = 2).
export function dayPay(row, unpaidLeaveCodes = DEFAULT_UNPAID_LEAVE_CODES) {
  const unpaid = unpaidLeaveCodes instanceof Set ? unpaidLeaveCodes : unpaidSetOf(unpaidLeaveCodes);
  const code = row?.statusCode ?? "";
  if (row?.leave) {
    const leaveHalves = Number(row.leave.tenths) >= 10 ? 2 : 1;
    const leavePaid = !(unpaid.has(row.leave.code) || unpaid.has(code));
    const leave = leavePaid ? { paid: leaveHalves, lop: 0 } : { paid: 0, lop: leaveHalves };
    if (leaveHalves === 2) return { ...leave, unsettled: false };
    // The other half of a half-day leave: worked (punched) = paid; no punch = loss of pay; not settled (in progress) = unsettled.
    if (row.status === "HALF_LEAVE") return { paid: leave.paid + 1, lop: leave.lop, unsettled: false };
    if (row.status === "HALF_LEAVE_NO_PUNCH") return { paid: leave.paid, lop: leave.lop + 1, unsettled: false };
    return { paid: leave.paid, lop: leave.lop + 1, unsettled: true };
  }
  if (PAID_DAY_CODES.has(code)) return { paid: 2, lop: 0, unsettled: false };
  if (HALF_LOP_CODES.includes(code)) return { paid: 1, lop: 1, unsettled: false };
  if (ABSENT_CODES.includes(code)) return { paid: 0, lop: 2, unsettled: false };
  return { paid: 0, lop: 2, unsettled: true };
}

// rows: the day rows of the days that count (already limited to the employment and the organization).
// -> { countedDays, paidDays, lopDays, unsettledDays } (days as numbers, multiples of 0.5; paidDays + lopDays = countedDays).
export function paidDaysOf(rows, unpaidLeaveCodes = DEFAULT_UNPAID_LEAVE_CODES) {
  const unpaid = unpaidSetOf(unpaidLeaveCodes);
  let paid = 0;
  let lop = 0;
  let unsettled = 0;
  for (const row of rows) {
    const day = dayPay(row, unpaid);
    paid += day.paid;
    lop += day.lop;
    if (day.unsettled) unsettled += 1;
  }
  return { countedDays: rows.length, paidDays: paid / 2, lopDays: lop / 2, unsettledDays: unsettled };
}
