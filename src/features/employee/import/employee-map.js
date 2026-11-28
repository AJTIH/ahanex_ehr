// Mapping tables and small cleaners for the employee import (legacy InteliQo -> CHAMS). Pure: no I/O.

export const CATEGORY_NAMES = { NATS: "Apprentice - NATS", TRAINEE: "Trainee", CONTRACT: "Contract", PERMANENT: "Permanent", POST_RETIREMENT: "Post-retirement contract" };

// The legacy hrm_emp_category id -> the HR Policy Draft 2 category. `inferred` marks a guess HR should look at.
//   1 PERMANENT, 12 PERMENENT DOC          -> Permanent
//   2 FIXED TERM 1, 3 INTERNAL CONTRACT, 7 FIXED TERM 2 -> Contract
//   4 PRIMARY PROBATION, 8 SECONDARY PROBATION, 9 PROBATION -> a probation is a period, not a category: Contract when the person
//     has a contract record, otherwise Permanent (both flagged)
//   5 APPRENTICESHIP -> Apprentice - NATS;  6 TRAINING, 10 EXTERNAL TRAINEE -> Trainee;  11 CONSULTAION -> not imported
export function categoryRule(legacyCategoryId, { hasContractRecord = false } = {}) {
  const id = Number(legacyCategoryId);
  const make = (stage, extra = {}) => ({ stage, categoryName: CATEGORY_NAMES[stage], probationApplies: stage === "CONTRACT" || stage === "PERMANENT", ...extra });
  if (id === 1 || id === 12) return make("PERMANENT");
  if (id === 2 || id === 3 || id === 7) return make("CONTRACT");
  if (id === 4 || id === 8 || id === 9) return make(hasContractRecord ? "CONTRACT" : "PERMANENT", { inferred: "probation_stage_inferred" });
  if (id === 5) return make("NATS");
  if (id === 6 || id === 10) return make("TRAINEE");
  if (id === 11) return { excluded: true, reason: "consultancy" };
  return { excluded: true, reason: "unknown_category", unknown: true };
}

// Why the employment ended. Unauthorised absence wins, then a recorded resignation, then retirement; otherwise OTHER.
export function endReasonFor({ resignStatus, unauthorisedAbsent, retirementDate, endDate }) {
  if (unauthorisedAbsent) return "ABSCONDED";
  if (Number(resignStatus) > 0) return "RESIGNED"; // a legacy flag may arrive as the text "0"
  if (retirementDate && endDate && retirementDate <= endDate) return "RETIRED";
  return "OTHER";
}

// CHAMS accepts 7 to 20 digits, optionally with a leading + and spaces. Anything else is not stored (the person still loads).
export function cleanMobile(raw) {
  const text = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  return /^\+?[0-9 ]{7,20}$/.test(text) && text.replace(/\D/g, "").length >= 7 ? text : null;
}

export function cleanEmail(raw) {
  const text = String(raw ?? "").trim().toLowerCase();
  if (!text || text.length > 190) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) ? text : null;
}

// A PERSON's name, not a list entry: every word gets a capital first letter and lower-case rest, a single letter stays a capital
// initial ("ANITHA A" -> "Anitha A", "K.P. NAIR" -> "K.P. Nair", "O'BRIEN" -> "O'Brien"), runs of spaces collapse, trailing dots and
// dashes go, and scripts without case (Malayalam) are left as written. No abbreviation list: "MD" is a name here, not a degree.
export function cleanPersonName(raw) {
  const text = String(raw ?? "").replace(/\s+/g, " ").trim().replace(/[.,;\-\s]+$/, "");
  if (!text) return "";
  return text
    .split(/([\s.\-'\u2019]+)/)
    .map((part) => (/^[\s.\-'\u2019]+$/.test(part) || !part ? part : part.length === 1 ? part.toUpperCase() : part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()))
    .join("");
}
