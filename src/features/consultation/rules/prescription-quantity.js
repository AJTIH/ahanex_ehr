// The quantity of a prescription line worked out from its frequency, duration and dose. Pure: no database, no framework.
// Only what can be read with certainty is calculated; anything else returns null and the doctor types the quantity.

const WORD_PER_DAY = [
  [/\b(once|1 time|one time)\b/i, 1],
  [/\b(twice|2 times|two times)\b/i, 2],
  [/\b(three times|thrice|3 times)\b/i, 3],
  [/\b(four times|4 times)\b/i, 4],
  [/\b(bed ?time|at night|night)\b/i, 1],
];
const CODE_PER_DAY = { OD: 1, BD: 2, BID: 2, TDS: 3, TID: 3, QID: 4, QDS: 4, HS: 1 };

// "1" = 1, "0.5" = 0.5, "1/2" = 0.5.
const amountOf = (n) => (n.includes("/") ? Number(n.split("/")[0]) / Number(n.split("/")[1]) : Number(n));

// How many times a day the medicine is taken: "1-0-1" = 2, "1-1-1-1" = 4, "BD" = 2, "once a day" = 1. null for SOS, STAT or anything unclear.
export function dosesPerDay(frequency) {
  const text = String(frequency ?? "").trim();
  if (!text) return null;
  const pattern = text.match(/^(\d+(?:[./]\d+)?(?:-\d+(?:[./]\d+)?){2,3})/);
  if (pattern) return pattern[1].split("-").reduce((sum, n) => sum + amountOf(n), 0);
  const code = text.split(/[\s(]/)[0].toUpperCase();
  if (Object.hasOwn(CODE_PER_DAY, code)) return CODE_PER_DAY[code];
  for (const [re, n] of WORD_PER_DAY) if (re.test(text)) return n;
  return null;
}

// "5 days" = 5, "2 weeks" = 14, "1 month" = 30, a bare "5" = 5 days. null when it cannot be read.
export function durationDays(duration) {
  const m = String(duration ?? "").trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(d|day|days|w|wk|wks|week|weeks|m|mo|month|months)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2] ?? "d";
  const days = unit.startsWith("w") ? n * 7 : unit.startsWith("m") ? n * 30 : n;
  return days > 0 ? days : null;
}

// Units per dose: "2 tablets" = 2, "1 capsule" = 1; a dose in mg, ml and so on counts as 1 (one unit of the item per dose).
export function unitsPerDose(dose) {
  const m = String(dose ?? "").trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(tablet|tablets|tab|tabs|capsule|capsules|cap|caps)\b/);
  return m ? Number(m[1]) : 1;
}

// A line given in steps keeps its steps in the two text columns, joined with " → ": frequency "1-0-1 → 1-0-0", duration "3 days → 5 days".
export const STEP_SEPARATOR = " → ";
export const joinSteps = (parts) => parts.map((p) => String(p ?? "").trim()).join(STEP_SEPARATOR);
// The steps of a stored line: [{ frequency, duration }]. A line with no separator is one step; a mismatch of counts is read as one step.
export function splitSteps(frequency, duration) {
  const f = String(frequency ?? "").split("→").map((x) => x.trim());
  const d = String(duration ?? "").split("→").map((x) => x.trim());
  if (f.length === d.length && f.length > 1) return f.map((fr, i) => ({ frequency: fr, duration: d[i] }));
  return [{ frequency: String(frequency ?? "").trim(), duration: String(duration ?? "").trim() }];
}

// The per-day figure of a step and its days: { perDay (units a day, dose counted), days, halved } or null when it cannot be read.
function stepFigures(frequency, duration, dose, perDayOf) {
  const days = durationDays(duration);
  if (days === null) return null;
  const alternate = /\balternate\b/i.test(String(frequency ?? ""));
  const fromMaster = perDayOf ? perDayOf(String(frequency ?? "").trim()) : null;
  const perDay = alternate && fromMaster == null ? 1 : fromMaster ?? dosesPerDay(frequency);
  if (perDay === null) return null;
  return { perDay: perDay * unitsPerDose(dose), days: alternate ? days / 2 : days };
}

function stepQuantity(frequency, duration, dose, perDayOf) {
  const days = durationDays(duration);
  if (days === null) return null;
  const alternate = /\balternate\b/i.test(String(frequency ?? ""));
  // The Frequencies master says how many units a day takes; a frequency it does not know is read from its text.
  const fromMaster = perDayOf ? perDayOf(String(frequency ?? "").trim()) : null;
  const perDay = alternate && fromMaster == null ? 1 : fromMaster ?? dosesPerDay(frequency);
  if (perDay === null) return null;
  return (alternate ? days / 2 : days) * perDay * unitsPerDose(dose);
}

// The quantity to supply, a whole number (rounded up), or null when a step's frequency or duration cannot be read.
// "Alternate days" halves the number of days. A stepped line adds up its steps.
//   perDayOf(frequencyName): units a day from the Frequencies master, or null/undefined when the master has no value for it
export function calculateQuantity({ frequency, duration, dose }, perDayOf = null) {
  let total = 0;
  for (const step of splitSteps(frequency, duration)) {
    const q = stepQuantity(step.frequency, step.duration, dose, perDayOf);
    if (q === null) return null;
    total += q;
  }
  const quantity = Math.ceil(total - 1e-9);
  return quantity >= 1 && quantity <= 100000 ? quantity : null;
}

const trim = (n) => String(Math.round(n * 100) / 100);

// The sum behind a calculated quantity, to show the doctor: "2 per day × 5 days = 10", a stepped line "(2 × 3 days) + (1 × 5 days) = 11 (rounded up from 10.5)".
// null when the quantity cannot be calculated.
export function describeQuantity({ frequency, duration, dose }, perDayOf = null) {
  const parts = [];
  let total = 0;
  for (const step of splitSteps(frequency, duration)) {
    const f = stepFigures(step.frequency, step.duration, dose, perDayOf);
    if (f === null) return null;
    parts.push(`${trim(f.perDay)} per day × ${trim(f.days)} ${f.days === 1 ? "day" : "days"}`);
    total += f.perDay * f.days;
  }
  const quantity = Math.ceil(total - 1e-9);
  if (quantity < 1 || quantity > 100000) return null;
  const sum = parts.length > 1 ? parts.map((p) => `(${p})`).join(" + ") : parts[0];
  return `${sum} = ${trim(total)}${quantity !== Math.round(total * 100) / 100 ? ` → ${quantity} (rounded up)` : ""}`;
}
