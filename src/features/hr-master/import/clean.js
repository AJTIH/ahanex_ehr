// Pure cleaning helpers for the legacy InteliQo lookup lists (no I/O, no database).
// They only PROPOSE a cleaned value; the owner approves every row in the review CSV before anything is imported
// (doc/plan/design-hrm-masters-and-numbering.md, "Import and review").

// Known spelling mistakes found in medi_hrm on 2026-11-21 (lower-case wrong word -> corrected word).
// A value ending in "(CONFIRM)" is a guess the owner must confirm in the review CSV.
export const SPELLING_FIXES = {
  conformation: "Confirmation",
  consultaion: "Consultation",
  permenent: "Permanent",
  housesurgency: "House Surgency (CONFIRM)",
  specializtion: "Specialization",
};

// Abbreviations kept as written (lower-case key -> the way they are shown).
const ACRONYMS = {
  mbbs: "MBBS", bsc: "BSc", msc: "MSc", md: "MD", ms: "MS", gnm: "GNM", anm: "ANM", cbse: "CBSE", icse: "ICSE",
  ib: "IB", kuhs: "KUHS", nios: "NIOS", iti: "ITI", dm: "DM", mch: "MCh", phd: "PhD", bed: "B.Ed", ba: "BA",
  bba: "BBA", bca: "BCA", mba: "MBA", mca: "MCA", mha: "MHA", bds: "BDS", mds: "MDS", bpt: "BPT", mpt: "MPT",
  dnb: "DNB", dgo: "DGO", dch: "DCH", ent: "ENT", icu: "ICU", hr: "HR", it: "IT", ssc: "SSC", hsc: "HSC",
  plus: "Plus", tmc: "TMC", tnc: "TNC", tmch: "TMCH", tssh: "TSSH", tdch: "TDCH",
};

// Short words that are ordinary words, not abbreviations ("LAW" is "Law", "BCA" stays "BCA").
const SHORT_WORDS = new Set(["law", "art", "eye", "bio", "sea", "lab", "gas", "oil", "man", "men", "new", "old", "day", "and", "the", "for", "not", "all", "any", "one", "two", "six", "ten", "fan", "dry", "wet", "hot", "pet", "sun", "air", "ice", "log", "web", "net", "pro", "sub", "non", "pre", "post", "doc"]);
const SMALL_WORDS = new Set(["of", "and", "in", "for", "the", "to", "on", "at", "by", "or", "a", "an"]);

// Collapse inner whitespace, trim, and drop trailing . , ; - (an "NA." typed by hand).
export function normalizeName(raw) {
  return String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.,;\-\s]+$/, "")
    .trim();
}

// Spelling fix for a single word, keeping the original shape when no fix is known.
function fixWord(word) {
  return Object.hasOwn(SPELLING_FIXES, word.toLowerCase()) ? SPELLING_FIXES[word.toLowerCase()] : null;
}

function caseWord(word, isFirst) {
  const lower = word.toLowerCase();
  if (Object.hasOwn(ACRONYMS, lower) && word === word.toUpperCase()) return ACRONYMS[lower]; // "Ms" and "Plus" written in mixed case stay as words
  if (!isFirst && SMALL_WORDS.has(lower)) return lower;
  if (/^[A-Z]{2,6}$/.test(word) && !/[AEIOU]/.test(word)) return word; // no vowel: MVSC, BVSC, CSC are abbreviations
  if (/^[A-Za-z]{1,3}$/.test(word) && word === word.toUpperCase() && !SHORT_WORDS.has(lower) && !SMALL_WORDS.has(lower)) return word; // a short unknown all-caps word is read as an abbreviation
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

// "BSC NURSING" -> "BSc Nursing". Separators (space / - ( ) , &) are kept exactly as they are.
export function properCase(name) {
  const parts = normalizeName(name).split(/([\s/\-(),&.]+)/);
  let seenWord = false;
  return parts
    .map((part) => {
      if (!part || /^[\s/\-(),&.]+$/.test(part)) return part;
      const isFirst = !seenWord;
      seenWord = true;
      return caseWord(part, isFirst);
    })
    .join("");
}

// Letters and digits only, lower-case: "B.A" and "BA", "EDANAD " and "Edanad" share a key. It matches the column collation
// (utf8mb4_0900_ai_ci, which ignores case and Latin accents): "Pondichéry" and "Pondichery" share a key. Combining marks of
// other scripts (the vowel signs and virama of Malayalam) are KEPT, so different Malayalam names never share a key.
export function dedupeKey(name) {
  return String(name ?? "")
    .normalize("NFD")
    .replace(/([A-Za-z])\p{M}+/gu, "$1")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]/gu, "");
}

// Groups of 2 or more rows with the same key under the same parent (a name repeated under different parents is fine).
export function groupDuplicates(rows) {
  const groups = new Map();
  for (const row of rows) {
    const parentId = row.parentId ?? null;
    const key = dedupeKey(row.name);
    if (!key) continue;
    const mapKey = `${parentId}|${key}`;
    if (!groups.has(mapKey)) groups.set(mapKey, { key, parentId, members: [] });
    groups.get(mapKey).members.push({ id: row.id, name: row.name });
  }
  return [...groups.values()].filter((group) => group.members.length > 1);
}

// What is untidy about the original text.
export function classifyIssues(raw) {
  const text = String(raw ?? "");
  const issues = [];
  if (!text.trim()) return ["empty"];
  if (text !== text.trim()) issues.push("padded");
  if (/\s{2,}/.test(text.trim())) issues.push("double_space");
  if (/[A-Z]/.test(text) && text === text.toUpperCase()) issues.push("all_caps");
  if (/[.,;\-]$/.test(text.trim())) issues.push("trailing_punctuation");
  return issues;
}

// The proposed value for the review CSV: spelling fixes first, then proper case.
export function proposeName(raw) {
  const issues = classifyIssues(raw);
  const cleaned = normalizeName(raw);
  let fixedBySpelling = false;
  const fixed = cleaned
    .split(/(\s+)/)
    .map((part) => {
      const fix = /^\s+$/.test(part) ? null : fixWord(part);
      if (fix) fixedBySpelling = true;
      return fix ?? part;
    })
    .join("");
  const proposed = fixedBySpelling ? properCase(fixed).replace(/\(Confirm\)/, "(CONFIRM)") : properCase(fixed);
  return { proposed, issues, fixedBySpelling };
}
