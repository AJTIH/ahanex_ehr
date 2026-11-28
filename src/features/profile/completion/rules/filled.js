// "Is this profile field filled?" for each field code of the completion checklist (profile_completion_fields.field_code).
// `facts` is one row of completionQueryRepository.listFacts(): the stored columns of the person's profile plus a few counts.
// A new field in the checklist needs its rule here; a code without a rule is treated as not filled (and shows up in the tests).
const has = (value) => value !== null && value !== undefined && String(value).trim() !== "";

export const FIELD_RULES = {
  DOB: (f) => has(f.date_of_birth),
  GENDER: (f) => has(f.gender),
  MARITAL_STATUS: (f) => has(f.marital_status),
  BLOOD_GROUP: (f) => has(f.blood_group_id),
  RELIGION: (f) => has(f.religion_id),
  NATIONALITY: (f) => has(f.nationality_id),
  GRADE: (f) => has(f.grade_id),
  MOBILE: (f) => has(f.mobile_no),
  SECONDARY_PHONE: (f) => has(f.secondary_phone),
  LANDLINE: (f) => has(f.phone),
  PERMANENT_ADDRESS: (f) => Number(f.has_permanent) > 0,
  PRESENT_ADDRESS: (f) => Number(f.has_present) > 0,
  LANGUAGES: (f) => Number(f.language_count) > 0,
  DOCTOR_TYPE: (f) => has(f.doctor_type_id),
  COUNCIL_REGISTRATION: (f) => Number(f.registration_count) > 0,
};

// The share of the counted fields that are filled. Doctor-only fields count only for an employee flagged as a doctor; with nothing to
// count the profile is complete (100), never a division by zero. `counted` = [{ fieldCode, doctorOnly }].
export function percentFor(facts, counted) {
  const applicable = counted.filter((field) => !field.doctorOnly || Number(facts.is_doctor) === 1);
  if (applicable.length === 0) return { filled: 0, total: 0, percent: 100, missing: [] };
  const missing = applicable.filter((field) => !(FIELD_RULES[field.fieldCode]?.(facts) ?? false));
  const filled = applicable.length - missing.length;
  return { filled, total: applicable.length, percent: Math.floor((filled * 100) / applicable.length), missing: missing.map((field) => field.fieldCode) };
}
