// Pure fee rules: which fee row applies, and what state each row is in. No database, no framework.
//
// A fee row is { feeType, doctorId (null = every doctor), categoryId (null = every category), amount (string "300.00"), effectiveFrom ("YYYY-MM-DD") }.
// Rows are never edited: a change is a new row from a later date, so the rule below looks only at what was in force on the visit date.

// The patient's registration and the visit are charged on the clinic's own calendar day (Asia/Kolkata), not UTC.
export function todayInClinic(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

// "300" -> "300.00", "300.5" -> "300.50". Whole rupees and paise only; never a float.
export function normalizeAmount(text) {
  const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(String(text ?? "").trim());
  if (!match) return null;
  return `${match[1]}.${(match[2] ?? "").padEnd(2, "0")}`;
}

// Adds two amounts exactly (paise as whole numbers).
export function addAmounts(a, b) {
  const paise = (v) => {
    const [r, p = "0"] = String(v).split(".");
    return Number(r) * 100 + Number(p.padEnd(2, "0"));
  };
  const total = paise(a) + paise(b);
  return `${Math.floor(total / 100)}.${String(total % 100).padStart(2, "0")}`;
}

// How specific a row is for the doctor and category being quoted: doctor + category (3), doctor only (2), category only (1), the clinic
// default (0). A row that names a different doctor or category does not apply at all (null).
function specificity(row, doctorId, categoryId) {
  const doctorMatch = row.doctorId != null && Number(row.doctorId) === Number(doctorId);
  const categoryMatch = row.categoryId != null && Number(row.categoryId) === Number(categoryId);
  if (row.doctorId != null && !doctorMatch) return null;
  if (row.categoryId != null && !categoryMatch) return null;
  if (doctorMatch && categoryMatch) return 3;
  if (doctorMatch) return 2;
  if (categoryMatch) return 1;
  return 0;
}

// The fee that applies on `onDate`: the most specific tier that has a row in force, and inside that tier the row with the latest
// effective date. Returns the row, or null when none applies (the caller refuses the booking: "No fee set").
// The registration fee ignores the doctor (pass doctorId null; a REGISTRATION row has no doctor).
export function resolveFee(rows, { feeType, doctorId = null, categoryId = null, onDate }) {
  let best = null;
  let bestRank = -1;
  for (const row of rows) {
    if (row.feeType !== feeType || row.effectiveFrom > onDate) continue;
    const rank = specificity(row, feeType === "REGISTRATION" ? null : doctorId, categoryId);
    if (rank === null) continue;
    if (rank > bestRank || (rank === bestRank && row.effectiveFrom > best.effectiveFrom)) {
      best = row;
      bestRank = rank;
    }
  }
  return best;
}

// For the fee list: for each scope (type + doctor + category) the newest row already in force is "CURRENT", an older one is
// "SUPERSEDED" and one that starts later is "SCHEDULED".
export function feeStateMap(rows, today) {
  const newestInForce = new Map();
  for (const row of rows) {
    if (row.effectiveFrom > today) continue;
    const key = `${row.feeType}|${row.doctorId ?? 0}|${row.categoryId ?? 0}`;
    const known = newestInForce.get(key);
    if (!known || row.effectiveFrom > known.effectiveFrom) newestInForce.set(key, row);
  }
  const states = new Map();
  for (const row of rows) {
    const key = `${row.feeType}|${row.doctorId ?? 0}|${row.categoryId ?? 0}`;
    states.set(row.id, row.effectiveFrom > today ? "SCHEDULED" : newestInForce.get(key)?.id === row.id ? "CURRENT" : "SUPERSEDED");
  }
  return states;
}
