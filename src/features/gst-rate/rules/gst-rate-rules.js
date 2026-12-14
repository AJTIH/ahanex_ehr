// Pure GST-rate rules, shared by the server, the validation schemas and the screens. A rate is a percentage kept as text with two decimals
// ("5.00"), never a float; dates are plain "YYYY-MM-DD" strings.

// "5" -> "5.00", "12.5" -> "12.50", 5 -> "5.00". Anything that is not 0 to 100 with at most two decimals gives null.
export function normalizeGstRate(value) {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(String(value ?? "").trim());
  if (!match) return null;
  const text = `${Number(match[1])}.${(match[2] ?? "").padEnd(2, "0")}`;
  return Number(text) <= 100 ? text : null;
}

// The same rate, whatever way it is written ("5", "5.0", "5.00", 5).
export const sameGstRate = (a, b) => {
  const x = normalizeGstRate(a);
  return x !== null && x === normalizeGstRate(b);
};

// A master row can be used on a NEW entry today: switched on, and its effective window covers today.
//   row: { rate, effectiveFrom, effectiveTo, isActive }
export const isRateInForce = (row, today) => Boolean(row.isActive) && row.effectiveFrom <= today && (row.effectiveTo == null || row.effectiveTo >= today);

// "5.00" -> "5%", "0.00" -> "0% (none)", "12.50" -> "12.5%".
export const gstRateLabel = (rate) => (Number(rate) === 0 ? "0% (none)" : `${Number(rate)}%`);
