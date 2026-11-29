// Pure rules for booking a visit: money in paise, dates in the clinic's calendar, free-revisit window, payment status. No database.

// "300.50" -> 30050 (whole paise). Amounts are exact text with at most 2 decimals everywhere else; this is only for comparing and summing.
export function toPaise(amount) {
  const [rupees, paise = "0"] = String(amount ?? "0").split(".");
  return Number(rupees) * 100 + Number(paise.padEnd(2, "0").slice(0, 2));
}

// 30050 -> "300.50"
export function fromPaise(paise) {
  return `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, "0")}`;
}

export const sumAmounts = (amounts) => fromPaise(amounts.reduce((total, a) => total + toPaise(a), 0));

// Whole days from isoA to isoB ("YYYY-MM-DD" calendar dates; negative when B is before A).
export function daysBetween(isoA, isoB) {
  return Math.round((new Date(`${isoB}T00:00:00Z`) - new Date(`${isoA}T00:00:00Z`)) / 86400000);
}

export function addDays(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Minutes after midnight, in the clinic's own time (India), for "is this session or slot already over".
export function nowMinutesInClinic(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(now);
  const get = (type) => Number(parts.find((p) => p.type === type).value);
  return (get("hour") % 24) * 60 + get("minute");
}

// The lowest token from 1 to `max` that no live visit holds (a cancelled visit's token is free again), or null when all `max` are held.
export function lowestFreeToken(liveTokens, max) {
  const held = new Set(liveTokens);
  for (let n = 1; n <= max; n += 1) if (!held.has(n)) return n;
  return null;
}

// The token a booking beyond the limit gets: one more than the highest token given so far (never a number already held).
export const overLimitToken = (liveTokens, max) => Math.max(max, ...liveTokens) + 1;

// A returning patient who sees the same doctor again within `freeDays` days of the last visit pays no consultation fee.
// `lastVisitDate` is the date of the most recent earlier visit with this doctor (or null). 0 days = the rule is off.
export function isFreeRevisit({ visitType, freeDays, lastVisitDate, visitDate }) {
  if (visitType !== "REVISIT" || !freeDays || !lastVisitDate) return false;
  const gap = daysBetween(lastVisitDate, visitDate);
  return gap >= 0 && gap <= freeDays;
}

// What the payments so far say about a bill: NO_CHARGE (nothing to pay), UNPAID, PART or PAID. `paid` is what was received, net of refunds.
export function paymentStatus(total, paid) {
  const t = toPaise(total);
  const p = toPaise(paid);
  if (t === 0) return "NO_CHARGE";
  if (p <= 0) return "UNPAID";
  return p >= t ? "PAID" : "PART";
}
