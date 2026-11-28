// Pure planning for the personal / contact / language import from the legacy InteliQo database (medi_hrm). No I/O here: one legacy row in,
// one plan out, plus the merge of a rehired person's several plans and the mapping to CHAMS ids. Design: doc/plan/design-hrm-profile-import-personal.md.
import { cleanDay } from "../../employee/import/employee-queries.js";

const LANGUAGES = ["malayalam", "hindi", "english", "tamil", "arabic"];
const KINDS = ["PERMANENT", "PRESENT"];
const flag = (value) => Number(value) === 1;
const text = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const legacyId = (value) => (Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : null);

export function planProfile(row, salutationGender, today) {
  const issues = [];
  const code = Number(row.em_gender);
  const gender = code === 1 ? "MALE" : code === 2 ? "FEMALE" : null;
  if (!gender) issues.push({ code: "unknown_gender", field: "gender" });
  const salutation = salutationGender?.get(Number(row.em_salutation));
  if (gender && ((salutation === "M" && gender === "FEMALE") || (salutation === "F" && gender === "MALE"))) issues.push({ code: "gender_salutation_mismatch", field: "gender" });

  let dateOfBirth = cleanDay(row.dob);
  if (dateOfBirth && dateOfBirth > today) dateOfBirth = null;
  if (!dateOfBirth) issues.push({ code: "bad_dob", field: "dateOfBirth" });

  let phone = text(row.em_phone) || null;
  if (phone && phone.length > 20) {
    phone = null;
    issues.push({ code: "bad_phone", field: "phone" });
  }

  const addresses = [];
  for (const [kind, line1, line2, pin, region] of [
    ["PERMANENT", row.addressPermnt1, row.addressPermnt2, row.hrm_pin1, row.em_region],
    ["PRESENT", row.addressPresent1, row.addressPresent2, row.hrm_pin2, row.hrm_region2],
  ]) {
    const first = text(line1).slice(0, 150);
    if (!first) {
      issues.push({ code: `empty_address_${kind}`, field: kind });
      continue;
    }
    let pincode = text(pin) || null;
    if (pincode && !/^\d{6}$/.test(pincode)) {
      pincode = null;
      issues.push({ code: `bad_pin_${kind}`, field: kind });
    }
    addresses.push({ kind, line1: first, line2: text(line2).slice(0, 150) || null, pincode, localityLegacyId: legacyId(region) });
  }

  return {
    emId: Number(row.em_id),
    updatedAt: row.update_date ?? null,
    profile: { dateOfBirth, gender, religionLegacyId: legacyId(row.hrm_religion), bloodLegacyId: legacyId(row.blood_slno), phone },
    addresses,
    issues,
  };
}

export function planLanguages(row) {
  const out = [];
  for (const name of LANGUAGES) {
    const canRead = flag(row?.[`${name}_read`]);
    const canWrite = flag(row?.[`${name}_write`]);
    const canSpeak = flag(row?.[`${name}_speak`]);
    if (canRead || canWrite || canSpeak) out.push({ language: name.toUpperCase(), canRead, canWrite, canSpeak });
  }
  return out;
}

const empty = (value) => value === null || value === undefined || value === "";
const addressKey = (a) => [a.line1, a.line2, a.pincode, a.localityLegacyId].join("|");

// Rehired people: the most recent plan wins (updatedAt descending, then em_id descending); what the winner lacks is filled from the next
// one; where two plans hold different values the field is listed (names and em_ids only, never values).
export function mergePlansForPerson(plans) {
  const sorted = [...plans].sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")) || b.emId - a.emId);
  const conflicts = [];
  const note = (field, holders) => {
    const distinct = new Set(holders.map((h) => h.value));
    if (distinct.size > 1) conflicts.push({ field, emIds: holders.map((h) => h.emId) });
  };

  const profile = {};
  for (const field of ["dateOfBirth", "gender", "religionLegacyId", "bloodLegacyId", "phone"]) {
    const holders = sorted.filter((p) => !empty(p.profile[field])).map((p) => ({ emId: p.emId, value: p.profile[field] }));
    profile[field] = holders[0]?.value ?? null;
    note(field, holders);
  }

  const addresses = [];
  for (const kind of KINDS) {
    const holders = sorted.map((p) => ({ emId: p.emId, address: p.addresses.find((a) => a.kind === kind) })).filter((h) => h.address);
    if (!holders.length) continue;
    addresses.push(holders[0].address);
    note(`address_${kind}`, holders.map((h) => ({ emId: h.emId, value: addressKey(h.address) })));
  }

  const byLanguage = new Map();
  for (const p of sorted) {
    for (const l of p.languages ?? []) {
      const cur = byLanguage.get(l.language) ?? { language: l.language, canRead: false, canWrite: false, canSpeak: false };
      byLanguage.set(l.language, { language: l.language, canRead: cur.canRead || l.canRead, canWrite: cur.canWrite || l.canWrite, canSpeak: cur.canSpeak || l.canSpeak });
    }
  }

  const seen = new Set();
  const issues = [];
  for (const p of sorted) {
    for (const i of p.issues ?? []) {
      const key = `${i.code}|${i.field ?? ""}`;
      if (!seen.has(key)) {
        seen.add(key);
        issues.push(i);
      }
    }
  }
  return { profile, addresses, languages: [...byLanguage.values()], issues, conflicts };
}

// Legacy ids -> CHAMS ids. A legacy master id without a CHAMS row becomes null plus an issue; district and state come from the locality.
export function buildProfileWrites(merged, maps) {
  const issues = [...merged.issues];
  const religionId = merged.profile.religionLegacyId === null ? null : (maps.religionIdByLegacy.get(merged.profile.religionLegacyId) ?? null);
  if (merged.profile.religionLegacyId !== null && religionId === null) issues.push({ code: "unmapped_religion", field: "religion" });
  const bloodId = merged.profile.bloodLegacyId === null ? null : (maps.bloodIdByLegacy.get(merged.profile.bloodLegacyId) ?? null);
  if (merged.profile.bloodLegacyId !== null && bloodId === null) issues.push({ code: "unmapped_blood_group", field: "bloodGroup" });

  const addresses = merged.addresses.map((a) => {
    const locality = a.localityLegacyId === null ? null : (maps.localityByLegacy.get(a.localityLegacyId) ?? null);
    if (a.localityLegacyId !== null && !locality) issues.push({ code: `unmapped_locality_${a.kind}`, field: a.kind });
    return { kind: a.kind, line1: a.line1, line2: a.line2, pincode: a.pincode, state_id: locality?.stateId ?? null, district_id: locality?.districtId ?? null, locality_id: locality?.id ?? null };
  });

  return {
    profile: { date_of_birth: merged.profile.dateOfBirth, gender: merged.profile.gender, religion_id: religionId, blood_group_id: bloodId, phone: merged.profile.phone },
    addresses,
    languages: merged.languages.map((l) => ({ language_code: l.language, can_read: l.canRead ? 1 : 0, can_write: l.canWrite ? 1 : 0, can_speak: l.canSpeak ? 1 : 0 })),
    issues,
  };
}
