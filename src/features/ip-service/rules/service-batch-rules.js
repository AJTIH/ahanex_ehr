// Pure rules of a service entry (the grid): what a row comes to, the totals of a save, and which time a row is dated. No database, no framework.
// Money is in paise inside and text outside; the clinic's clock is Asia/Kolkata (+05:30).
import { discountOf, fromPaise, toPaise } from "../../ip-room-rent/rules/rent-rules.js";

// A row's money: amount = rate x units; a discount percent (if any) is taken off it; all in paise, rounded to the paisa.
export function rowLine({ rate, quantity, discountPercent = null }) {
  const amount = fromPaise(toPaise(rate) * Number(quantity));
  const discountAmount = discountPercent ? discountOf(amount, { type: "PERCENT", value: discountPercent }) ?? "0.00" : "0.00";
  return { amount, discountAmount, netAmount: fromPaise(toPaise(amount) - toPaise(discountAmount)) };
}

// The totals of the lines of a save (or of an entry): gross (amounts), discount and net.
export function batchTotals(lines) {
  const sum = (key) => fromPaise(lines.reduce((t, l) => t + toPaise(l[key]), 0));
  return { gross: sum("amount"), discount: sum("discountAmount"), net: sum("netAmount") };
}

const GRACE_MS = 5 * 60 * 1000;

// The instant a row is dated: its own date and time, else the entry's, else now. Returns { at } or { error }. A time in the future (5 minutes' grace for clock
// differences) or before the admission is refused.
export function rowTime({ entryDate = null, entryTime = null, performedDate = null, performedTime = null, now = new Date(), admittedAt }) {
  const date = performedDate ?? entryDate;
  const time = performedDate ? performedTime : entryTime;
  let at = now;
  if (date) {
    at = new Date(`${date}T${time}:00+05:30`);
    // A date such as 30 February is read by JavaScript as the next month: only a date that is in the calendar counts.
    if (Number.isNaN(at.getTime()) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) return { error: "Enter a valid date and time." };
  }
  if (at.getTime() > now.getTime() + GRACE_MS) return { error: "The time cannot be in the future." };
  if (at.getTime() < new Date(admittedAt).getTime()) return { error: "The time cannot be before the admission." };
  return { at };
}
