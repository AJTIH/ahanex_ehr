// Money of payroll generation in integer cents; amounts are DECIMAL strings end to end, never float math.
import { fromCents } from "@/features/wage/rules/payLineRules";

const AMOUNT = /^(\d{1,10})(?:\.(\d{1,2}))?$/;

// "1500.10" -> 150010; zero is allowed here (unlike payLineRules.toCents). Throws on anything else.
function centsOf(amountText) {
  const match = AMOUNT.exec(String(amountText ?? "").trim());
  if (!match) throw new Error("Invalid money amount.");
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

// amount * paidDays / daysInMonth, rounded half up to the whole rupee (design section 7), returned with two decimals.
// paidDays is a multiple of 0.5 between 0 and daysInMonth (never above 100%); the work is done in half days, in integers.
export function prorate(amountText, paidDays, daysInMonth) {
  const cents = centsOf(amountText);
  if (!Number.isInteger(daysInMonth) || daysInMonth <= 0 || daysInMonth > 366) throw new Error("Invalid day count.");
  if (typeof paidDays !== "number" || !Number.isFinite(paidDays) || paidDays < 0 || paidDays > daysInMonth) throw new Error("Invalid paid days.");
  const paidHalves = paidDays * 2;
  if (!Number.isInteger(paidHalves)) throw new Error("Paid days must be a whole or half day.");
  const numerator = cents * paidHalves; // cents x half days
  const denominator = daysInMonth * 200; // one rupee of cents x half days
  const rupees = Math.floor((2 * numerator + denominator) / (2 * denominator));
  return fromCents(rupees * 100);
}

export function sumCents(list) {
  return fromCents(list.reduce((total, amount) => total + centsOf(amount), 0));
}
