// Pure planning for the STATUTORY and BANK sections of the legacy (medi_hrm) import. No I/O, no crypto, no database: legacy rows in, plans out.
// Design: doc/plan/design-hrm-profile-import-sensitive.md, owner decisions of 2026-11-22: Aadhaar, NPS, LWF, licence and the bank branch are
// NOT imported. A plan holds plaintext values and so lives IN MEMORY ONLY - nothing here (or in its callers) writes a value to disk, a log or
// an audit row. Everything that leaves the process is a count, a field NAME, an em_id or an issue CODE.
//
// Formats are NOT copied: each value is checked with the field schema the app's own save uses (sensitive-validation.js), so the import can
// never accept what the app would reject, and the normalisation (upper-case, spaces / hyphens removed) is the app's.
import { accountNoField, esiNoField, ifscField, panField, passportField, pfNoField, uanField } from "../validations/sensitive-validation.js";

export const STATUTORY_NUMBERS = ["pan", "passport", "pfNo", "uan", "esiNo"];
export const STATUTORY_STATUSES = ["pfStatus", "esiStatus"];
export const BANK_NUMBERS = ["accountNo", "ifsc"];
const STATUTORY_FIELDS = [...STATUTORY_NUMBERS, ...STATUTORY_STATUSES, "pfesi"];
export const sectionOfField = (field) => (STATUTORY_FIELDS.includes(field) ? "statutory" : "bank");

const NUMBER_RULES = {
  pan: { schema: panField, bad: "bad_pan" },
  passport: { schema: passportField, bad: "bad_passport" },
  pfNo: { schema: pfNoField, bad: "bad_pf_no" },
  uan: { schema: uanField, bad: "bad_uan" },
  esiNo: { schema: esiNoField, bad: "bad_esi_no" },
  accountNo: { schema: accountNoField, bad: "bad_account" },
  ifsc: { schema: ifscField, bad: "bad_ifsc" },
};

const PLACEHOLDER_WORDS = new Set(["NA", "N/A", "NIL", "NULL", "NONE", "NOT", "NOT AVAILABLE", "APPLIED", "PENDING"]);

// Trim, collapse inner whitespace; then blank / only zeros-dashes-dots-slashes / a placeholder word = empty (NOT an error).
export function cleanValue(raw) {
  const value = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!value) return { kind: "empty", value: null };
  if (/^[0\-./\s]+$/.test(value)) return { kind: "placeholder", cls: "zeros_or_marks", value: null };
  const upper = value.toUpperCase();
  if (PLACEHOLDER_WORDS.has(upper)) return { kind: "placeholder", cls: upper.toLowerCase().replace(/[^a-z]+/g, "_"), value: null };
  return { kind: "value", value };
}

const bucket = (length) => (length < 6 ? "<6" : length <= 9 ? "6-9" : length <= 12 ? "10-12" : length <= 16 ? "13-16" : length <= 20 ? "17-20" : ">20");
const legacyId = (value) => (Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : null);

// One raw legacy value -> the normalised value, or null. Pushes a stat (counts) and, for a bad format, an issue code.
function checkNumber(key, raw, ctx) {
  const { schema, bad } = NUMBER_RULES[key];
  const cleaned = cleanValue(raw);
  if (cleaned.kind === "empty") {
    ctx.stats.push({ field: key, kind: "empty" });
    return { value: null, present: false };
  }
  if (cleaned.kind === "placeholder") {
    ctx.stats.push({ field: key, kind: `placeholder:${cleaned.cls}` });
    return { value: null, present: false };
  }
  const parsed = schema.safeParse(cleaned.value);
  if (!parsed.success || typeof parsed.data !== "string") {
    ctx.issues.push({ emId: ctx.emId, code: bad, field: key });
    ctx.stats.push({ field: key, kind: "bad", length: bucket(cleaned.value.length) });
    return { value: null, present: true };
  }
  ctx.stats.push({ field: key, kind: "valid" });
  return { value: parsed.data, present: true };
}

// 1 / Y / YES -> 1, empty and the usual "no" words -> 0 (not an error), anything else -> 0 + bad_<field>. `explicit` is null when the
// legacy value was empty, so a rehire merge can tell "said no" from "said nothing".
function checkStatus(key, raw, ctx) {
  const text = String(raw ?? "").trim().toUpperCase();
  if (!text) return null;
  if (["1", "Y", "YES", "TRUE"].includes(text)) return 1;
  if (["0", "N", "NO", "FALSE", "NA", "N/A", "NIL", "-"].includes(text)) return 0;
  ctx.issues.push({ emId: ctx.emId, code: `bad_${key === "pfStatus" ? "pf" : "esi"}_status`, field: key });
  return 0;
}

// One legacy employee (`personal`: its hrm_emp_personal row, `pfesiRows`: its hrm_emp_pfesi rows, later row = newer) -> a plan.
export function planSensitive(emId, personal, pfesiRows = []) {
  const ctx = { emId: Number(emId), issues: [], stats: [] };
  const statutory = { pan: null, passport: null, pfNo: null, uan: null, esiNo: null, pfStatus: null, esiStatus: null };
  let statutoryTouched = false;
  const bank = { bankSlno: null, accountNo: null, ifsc: null };
  let bankTouched = false;

  const pick = (key, raws, target) => {
    const seen = [];
    for (const raw of raws) {
      const { value, present } = checkNumber(key, raw, ctx);
      if (present) target.touched = true;
      if (value !== null) seen.push(value);
    }
    if (new Set(seen).size > 1) ctx.issues.push({ emId: ctx.emId, code: `conflict_${key}`, field: key });
    return seen.length ? seen[seen.length - 1] : null;
  };

  const stat = { touched: false };
  if (personal) {
    statutory.pan = pick("pan", [personal.em_pan_no], stat);
    statutory.passport = pick("passport", [personal.em_passport_no], stat);
  }
  const rows = pfesiRows ?? [];
  if (rows.length > 1) ctx.issues.push({ emId: ctx.emId, code: "duplicate_pfesi_row", field: "pfesi" });
  statutory.pfNo = pick("pfNo", rows.map((r) => r.em_pf_no), stat);
  statutory.uan = pick("uan", rows.map((r) => r.em_uan_no), stat);
  statutory.esiNo = pick("esiNo", rows.map((r) => r.em_esi_no), stat);
  for (const [key, column] of [["pfStatus", "em_pf_status"], ["esiStatus", "em_esi_status"]]) {
    const values = rows.map((r) => checkStatus(key, r[column], ctx)).filter((v) => v !== null);
    statutory[key] = values.length ? values[values.length - 1] : null;
    if (statutory[key] === 1) stat.touched = true;
  }
  statutoryTouched = stat.touched;

  if (personal) {
    bank.bankSlno = legacyId(personal.em_bank);
    if (bank.bankSlno) bankTouched = true;
    const b = { touched: false };
    bank.accountNo = pick("accountNo", [personal.em_account_no], b);
    bank.ifsc = pick("ifsc", [personal.em_ifsc], b);
    bankTouched = bankTouched || b.touched;
    // salarytype is only COUNTED: no CHAMS salary-type master carries a legacy id, so nothing is mapped (design, findings).
    if (legacyId(personal.salarytype)) ctx.stats.push({ field: "salary_type", kind: "unmapped" });
  }

  return { emId: ctx.emId, statutory, bank, touched: { statutory: statutoryTouched, bank: bankTouched }, issues: ctx.issues, stats: ctx.stats };
}

const firstOf = (plans, read) => {
  const values = plans.map(read).filter((v) => v !== null && v !== undefined);
  return { value: values.length ? values[0] : null, differs: new Set(values).size > 1 };
};

// The plans of ONE person, newest employment first: per field the first non-empty value wins; differing non-empty values are a
// conflict_<field> issue (code only). Also derives the flags that need the merged view.
export function mergeSensitivePlans(plansNewestFirst) {
  const plans = plansNewestFirst;
  const emIds = plans.map((p) => p.emId);
  const lead = emIds[0];
  const issues = plans.flatMap((p) => p.issues);
  const statutory = {};
  for (const key of [...STATUTORY_NUMBERS, ...STATUTORY_STATUSES]) {
    const { value, differs } = firstOf(plans, (p) => p.statutory[key]);
    statutory[key] = STATUTORY_STATUSES.includes(key) ? value ?? 0 : value;
    if (differs && STATUTORY_STATUSES.includes(key)) issues.push({ emId: lead, code: `conflict_${key}`, field: key });
    // number conflicts across a person's employments (not across one em_id's own rows, planSensitive already did that)
    if (differs && !STATUTORY_STATUSES.includes(key) && plans.length > 1) issues.push({ emId: lead, code: `conflict_${key}`, field: key });
  }
  const bank = { bankSlno: null, accountNo: null, ifsc: null, bankId: null };
  for (const key of ["bankSlno", "accountNo", "ifsc"]) {
    const { value, differs } = firstOf(plans, (p) => p.bank[key]);
    bank[key] = value;
    if (differs && plans.length > 1) issues.push({ emId: lead, code: `conflict_${key === "bankSlno" ? "bank" : key}`, field: key === "bankSlno" ? "bankId" : key });
  }

  for (const [status, number, label] of [["pfStatus", "pfNo", "pf"], ["esiStatus", "esiNo", "esi"]]) {
    if (statutory[status] === 1 && !statutory[number]) issues.push({ emId: lead, code: "status_without_number", field: status });
    if (statutory[number] && !statutory[status]) issues.push({ emId: lead, code: "number_without_status", field: label === "pf" ? "pfNo" : "esiNo" });
  }
  // under 8 characters: last4 is empty by design (profile-crypto MIN_LENGTH_FOR_TAIL)
  for (const key of ["passport", "pfNo", "uan", "esiNo"]) if (statutory[key] && statutory[key].replace(/[\s-]+/g, "").length < 8) issues.push({ emId: lead, code: "short_for_tail", field: key });
  if (bank.accountNo && bank.accountNo.length < 8) issues.push({ emId: lead, code: "short_for_tail", field: "accountNo" });

  return {
    emIds,
    personId: null,
    statutory,
    bank,
    touched: { statutory: plans.some((p) => p.touched.statutory), bank: plans.some((p) => p.touched.bank) },
    issues,
    stats: plans.flatMap((p) => p.stats),
  };
}

// The names of the fields that survived planning = what a section row would hold (also the audit "fields" list: names only).
export function statutoryFields(person) {
  const s = person.statutory;
  return [...STATUTORY_NUMBERS.filter((k) => s[k]), ...STATUTORY_STATUSES.filter((k) => s[k] === 1)];
}
export function bankFields(person) {
  const b = person.bank;
  return [...(b.bankId ? ["bankId"] : []), ...BANK_NUMBERS.filter((k) => b[k])];
}
export const survivorsOf = (person, section) => (section === "statutory" ? statutoryFields(person) : bankFields(person));

// A PAN held by more than one person: NONE of the group gets it (we cannot know who is right). Changes `people` in place and returns the
// groups for the HR conflicts file: [{ group, field, emId }] - em_ids only, never the number.
export function dropDuplicateHashes(people) {
  const owners = new Map();
  for (const person of people) {
    if (!person.statutory.pan) continue;
    (owners.get(person.statutory.pan) ?? owners.set(person.statutory.pan, []).get(person.statutory.pan)).push(person);
  }
  const conflicts = [];
  let group = 0;
  for (const holders of owners.values()) {
    if (holders.length < 2) continue;
    group += 1;
    for (const person of holders) {
      person.statutory.pan = null;
      person.issues.push({ emId: person.emIds[0], code: "duplicate_pan", field: "pan" });
      for (const emId of person.emIds) conflicts.push({ group, field: "pan", em_id: emId });
    }
  }
  return conflicts;
}

// ---- banks ----

const normName = (value) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]+/g, "");
const prefixOf = (ifsc) => String(ifsc ?? "").toUpperCase().replace(/\s+/g, "").slice(0, 4);

// chamsBanks: [{ id, name, legacy_id }] of the campus; legacyBanks: hrm_bank rows. Resolution order per person: (1) slno -> banks.legacy_id,
// (2) the legacy bank's name -> banks.name (case / space / punctuation-insensitive), (3) the person's IFSC prefix -> the one bank whose
// legacy rows carry that prefix, else none. No bank is ever created.
export function buildBankIndex(chamsBanks, legacyBanks) {
  const byLegacy = new Map();
  const byName = new Map();
  for (const b of chamsBanks) {
    if (b.legacy_id !== null && b.legacy_id !== undefined) byLegacy.set(Number(b.legacy_id), Number(b.id));
    byName.set(normName(b.name), Number(b.id));
  }
  const legacyBySlno = new Map(legacyBanks.map((l) => [Number(l.bank_slno), l]));
  const idOfLegacy = (legacy) => {
    if (!legacy) return null;
    const direct = byLegacy.get(Number(legacy.bank_slno));
    if (direct) return direct;
    return byName.get(normName(legacy.bank_mastname)) ?? byName.get(normName(legacy.bank_name)) ?? null;
  };
  const prefixToBanks = new Map();
  const prefixesOfBank = new Map();
  for (const legacy of legacyBanks) {
    const id = idOfLegacy(legacy);
    const prefix = prefixOf(legacy.bank_ifsc);
    if (!id || prefix.length !== 4) continue;
    (prefixToBanks.get(prefix) ?? prefixToBanks.set(prefix, new Set()).get(prefix)).add(id);
    (prefixesOfBank.get(id) ?? prefixesOfBank.set(id, new Set()).get(id)).add(prefix);
  }
  return { byLegacy, legacyBySlno, idOfLegacy, prefixToBanks, prefixesOfBank };
}

// Sets person.bank.bankId and adds unmapped_bank / ifsc_bank_mismatch. `unmappedSlno` (a legacy bank id, never personal data) is left on
// the bank plan so the caller can count the unmapped banks.
export function applyBank(person, index) {
  const { bank } = person;
  const lead = person.emIds[0];
  const prefix = prefixOf(bank.ifsc);
  let bankId = null;
  if (bank.bankSlno) bankId = index.idOfLegacy(index.legacyBySlno.get(bank.bankSlno) ?? { bank_slno: bank.bankSlno });
  if (!bankId && prefix.length === 4) {
    const candidates = index.prefixToBanks.get(prefix);
    if (candidates?.size === 1) bankId = [...candidates][0];
  }
  bank.bankId = bankId;
  if (!bankId && (bank.bankSlno || bank.ifsc)) {
    person.issues.push({ emId: lead, code: "unmapped_bank", field: "bankId" });
    bank.unmappedSlno = bank.bankSlno ?? null;
  }
  const known = bankId ? index.prefixesOfBank.get(bankId) : null;
  if (bankId && bank.ifsc && known?.size && !known.has(prefix)) person.issues.push({ emId: lead, code: "ifsc_bank_mismatch", field: "ifsc" });
}
