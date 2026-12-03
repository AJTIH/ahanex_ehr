import { CHILD_BELOW_YEARS, VITAL_THRESHOLDS } from "../constants/assessment-constants";

const toNumber = (v) => {
  if (v === null || v === undefined || String(v).trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

// BMI = weight (kg) / height (m)^2, one decimal; null until both are entered.
export function bmi(weightKg, heightCm) {
  const w = toNumber(weightKg);
  const h = toNumber(heightCm);
  if (w === null || h === null || w <= 0 || h <= 0) return null;
  const metres = h / 100;
  return Math.round((w / (metres * metres)) * 10) / 10;
}

// "adult" or "child" from the age in years (an unknown age is treated as adult).
export function ageBand(ageYears) {
  return typeof ageYears === "number" && ageYears < CHILD_BELOW_YEARS ? "child" : "adult";
}

// "LOW", "HIGH" or null (normal, not entered, or no threshold for this band).
export function vitalFlag(key, value, band = "adult") {
  const n = toNumber(value);
  if (n === null) return null;
  const set = VITAL_THRESHOLDS[key];
  if (!set) return null;
  const range = band in set ? set[band] : set.adult;
  if (!range) return null;
  if (range.low !== null && n < range.low) return "LOW";
  if (range.high !== null && n > range.high) return "HIGH";
  return null;
}

// Every abnormal observation of an assessment: [{ key, flag }]. `values` holds the vitals as typed (strings or numbers).
export function abnormalVitals(values, band = "adult") {
  const out = [];
  for (const key of Object.keys(VITAL_THRESHOLDS)) {
    if (key === "bmi") continue;
    const flag = vitalFlag(key, values[key], band);
    if (flag) out.push({ key, flag });
  }
  const flag = vitalFlag("bmi", bmi(values.weightKg, values.heightCm), band);
  if (flag) out.push({ key: "bmi", flag });
  return out;
}

// Allergy answers: UNKNOWN is never "no known allergies". "NONE" only when all three are answered NO.
export function allergySummary(a) {
  const answers = [a.allergyDrug, a.allergyFood, a.allergyOther];
  if (answers.includes("YES")) return "PRESENT";
  if (answers.every((v) => v === "NO")) return "NONE";
  return "NOT_VERIFIED";
}

const REACTION_SEVERITY = { MILD: "mild", MODERATE: "moderate", SEVERE: "severe" };

// The allergies of an assessment in words, for the summaries: { state: PRESENT | NONE | NOT_VERIFIED, lines: ["Medicine: Penicillin"], reaction }.
// `a` carries the allergy answers and names as the form or the saved assessment has them.
export function allergyBrief(a) {
  const types = [
    ["Medicine", a.allergyDrug, a.allergyDrugDetails],
    ["Food", a.allergyFood, a.allergyFoodDetails],
    ["Other", a.allergyOther, a.allergyOtherDetails],
  ];
  const state = allergySummary(a);
  const lines = types.filter(([, answer]) => answer === "YES").map(([label, , details]) => `${label}: ${details || "not named"}`);
  const reaction = [a.allergyReaction, REACTION_SEVERITY[a.allergySeverity] ? `${REACTION_SEVERITY[a.allergySeverity]} severity` : null].filter(Boolean).join(" · ");
  return { state, lines, reaction };
}

// The normal range { low, high } of a vital for an age band (null when it has none).
export function vitalRange(key, band = "adult") {
  const set = VITAL_THRESHOLDS[key];
  if (!set) return null;
  return band in set ? set[band] : set.adult;
}

// Fall risk from the number of risk factors ticked (history of falls, difficulty walking, dizziness, mobility assistance needed):
// none = LOW, one or two = MODERATE, three or four = HIGH. A default rule: the clinic's nursing head should confirm it (open-questions.md).
export function fallRiskFrom(count) {
  if (count <= 0) return "LOW";
  return count <= 2 ? "MODERATE" : "HIGH";
}

// ---- Pregnancy -------------------------------------------------------------------------------------------------------------------------
const DAY_MS = 86400000;
const toUtc = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(String(iso ?? "")) ? Date.parse(`${iso}T00:00:00Z`) : null);

// Whether the pregnancy section is shown: female patients only (any age). The clinic's per-department switch is not built yet (open-questions.md).
export function pregnancyEligible(patient) {
  return patient?.gender === "FEMALE";
}

// The expected date of delivery from the last menstrual period (Naegele: LMP + 280 days), as YYYY-MM-DD, or null.
export function eddFromLmp(lmp) {
  const t = toUtc(lmp);
  return t === null ? null : new Date(t + 280 * DAY_MS).toISOString().slice(0, 10);
}

// The gestational age on a date from the last menstrual period: { weeks, days }, or null when there is no LMP, it is after that date, or it
// is more than 45 weeks earlier (not a believable pregnancy).
export function gestationalAge(lmp, on) {
  const a = toUtc(lmp);
  const b = toUtc(on);
  if (a === null || b === null || b < a) return null;
  const total = Math.floor((b - a) / DAY_MS);
  if (total > 45 * 7) return null;
  return { weeks: Math.floor(total / 7), days: total % 7 };
}
