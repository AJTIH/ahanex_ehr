// The totals at the right of the Attendance sheet, worked out from the day rows of one person's month (rows from month-view buildRows). Pure.
// Assumptions HR confirms (doc/plan/plan-hrm-attendance-sheet-s6.md): P = a worked day (a late day is still worked); HD = a half day of loss of pay, which
// pays 0.5; OFF = weekly / night / compensatory / duty off; LV = approved PAID leave; Calc. Days = P + 0.5 x HD + OFF + H + HP + LV.
export const PRESENT_CODES = Object.freeze(["P", "LC", "ODP", "MPP", "OHP"]);
export const HALF_LOP_CODES = Object.freeze(["HD", "CHD", "EGHD"]);
export const OFF_CODES = Object.freeze(["WOFF", "NOFF", "COFF", "DOFF"]);
export const ABSENT_CODES = Object.freeze(["A", "UA"]);
const UNPAID_LEAVE_CODES = Object.freeze(["LWP", "ESI"]);

const round1 = (n) => Math.round(n * 10) / 10;

// rows: [{ statusCode, status, leave: { code, tenths } | null }]; monthDays: the length of the month. -> { P, HD, OFF, H, HP, LV, A, ESI, calcDays, days }
export function sheetTotals(rows, monthDays) {
  const t = { P: 0, HD: 0, OFF: 0, H: 0, HP: 0, LV: 0, A: 0, ESI: 0 };
  for (const row of rows) {
    const code = row.statusCode;
    if (row.leave) {
      const days = Number(row.leave.tenths) / 10;
      const leaveCode = row.leave.code;
      if (leaveCode === "ESI" || code === "ESI") t.ESI += days;
      else if (!UNPAID_LEAVE_CODES.includes(leaveCode) && !UNPAID_LEAVE_CODES.includes(code)) t.LV += days;
      // The other half of a half-day leave: worked when the person punched, otherwise unpaid (it pays nothing).
      if (days < 1 && row.status === "HALF_LEAVE") t.P += 0.5;
      continue;
    }
    if (PRESENT_CODES.includes(code)) t.P += 1;
    else if (HALF_LOP_CODES.includes(code)) t.HD += 1;
    else if (OFF_CODES.includes(code)) t.OFF += 1;
    else if (code === "H") t.H += 1;
    else if (code === "HP") t.HP += 1;
    else if (ABSENT_CODES.includes(code)) t.A += 1;
  }
  const calcDays = round1(t.P + 0.5 * t.HD + t.OFF + t.H + t.HP + t.LV);
  return { P: round1(t.P), HD: t.HD, OFF: t.OFF, H: t.H, HP: t.HP, LV: round1(t.LV), A: t.A, ESI: round1(t.ESI), calcDays, days: monthDays };
}
