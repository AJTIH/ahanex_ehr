import { nameTokens, normalizeMobile } from "./patient-normalize.js";

// Duplicate detection (plan section 5.2). Pure: the service loads candidate rows (same mobile, or same birth date) and this
// decides how much each one looks like the person being registered. It never merges anything and never blocks by itself:
//   STRONG    same mobile AND the same or a similar name     -> the user must confirm "register anyway" (audited)
//   POSSIBLE  same name and same birth date, or same mobile with a different name (a family may share one phone) -> warn only
// An estimated birth date is a guess, so it never counts as a match.

export const MATCH = { STRONG: "STRONG", POSSIBLE: "POSSIBLE" };

// One edit (insert, delete or change of a letter) apart: a typing slip.
function withinOneEdit(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return short.slice(i) === long.slice(i + 1);
}

// SAME: the same words in any order. SIMILAR: all the words of the shorter name (two or more) are inside the longer one
// ("Ajith Arjun" / "Ajith Arjun K"), or the names differ by one typing slip. DIFFERENT: anything else.
export function compareNames(a, b) {
  const x = nameTokens(a);
  const y = nameTokens(b);
  if (x.length === 0 || y.length === 0) return "DIFFERENT";
  const sx = [...x].sort().join(" ");
  const sy = [...y].sort().join(" ");
  if (sx === sy) return "SAME";
  const [small, large] = x.length <= y.length ? [x, y] : [y, x];
  if (small.length >= 2 && small.every((token) => large.includes(token))) return "SIMILAR";
  if (sx.length >= 5 && withinOneEdit(sx, sy)) return "SIMILAR";
  return "DIFFERENT";
}

// `input`: { fullName, mobileNo, dateOfBirth, dobIsEstimated }. `candidate`: a patient (camelCase, as the repository returns it).
// Returns null (not a duplicate) or { level, reasons: [...] }.
export function classifyCandidate(input, candidate) {
  const inputMobile = normalizeMobile(input.mobileNo);
  const sameMobile = inputMobile !== "" && inputMobile === normalizeMobile(candidate.mobileNo);
  const names = compareNames(input.fullName, candidate.fullName);
  const nameMatches = names === "SAME" || names === "SIMILAR";
  const nameReason = names === "SAME" ? "SAME_NAME" : "SIMILAR_NAME";
  const dobTrusted = !input.dobIsEstimated && !candidate.dobIsEstimated;
  const sameDob = dobTrusted && Boolean(input.dateOfBirth) && Boolean(candidate.dateOfBirth) && String(input.dateOfBirth).slice(0, 10) === String(candidate.dateOfBirth).slice(0, 10);

  if (sameMobile && nameMatches) return { level: MATCH.STRONG, reasons: ["SAME_MOBILE", nameReason] };
  if (nameMatches && sameDob) return { level: MATCH.POSSIBLE, reasons: [nameReason, "SAME_DOB"] };
  if (sameMobile) return { level: MATCH.POSSIBLE, reasons: ["SHARED_MOBILE"] };
  return null;
}

// Strong matches first, then possible; the newest registration first inside a level. At most `limit` rows are returned.
export function findDuplicates(input, candidates, limit = 10) {
  const found = [];
  for (const candidate of candidates) {
    const result = classifyCandidate(input, candidate);
    if (result) found.push({ patient: candidate, ...result });
  }
  const rank = { [MATCH.STRONG]: 0, [MATCH.POSSIBLE]: 1 };
  found.sort((a, b) => rank[a.level] - rank[b.level] || String(b.patient.registeredAt).localeCompare(String(a.patient.registeredAt)));
  return found.slice(0, limit);
}
