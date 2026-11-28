// The profile-completion checklist of a campus (table profile_completion_fields, migration 0060): one row per profile field, with the
// default ticks. INSERT IGNORE on (campus_id, field_code), so a tick HR changed on Settings -> HRM -> Profile completion is never reset.
// Migration 0060 seeds the campuses that already exist; this covers a fresh database and a campus added later.

// [field_code, label, section, doctor_only, counts, sort_order]
const FIELDS = [
  ["DOB", "Date of birth", "PERSONAL", 0, 1, 10],
  ["GENDER", "Gender", "PERSONAL", 0, 1, 20],
  ["MARITAL_STATUS", "Marital status", "PERSONAL", 0, 0, 30],
  ["BLOOD_GROUP", "Blood group", "PERSONAL", 0, 1, 40],
  ["RELIGION", "Religion", "PERSONAL", 0, 1, 50],
  ["NATIONALITY", "Nationality", "PERSONAL", 0, 0, 60],
  ["GRADE", "Grade", "PERSONAL", 0, 1, 70],
  ["MOBILE", "Mobile number", "CONTACT", 0, 1, 80],
  ["SECONDARY_PHONE", "Secondary phone", "CONTACT", 0, 0, 90],
  ["LANDLINE", "Landline", "CONTACT", 0, 0, 100],
  ["PERMANENT_ADDRESS", "Permanent address", "CONTACT", 0, 1, 110],
  ["PRESENT_ADDRESS", "Present address", "CONTACT", 0, 1, 120],
  ["LANGUAGES", "Languages", "LANGUAGES", 0, 0, 130],
  ["DOCTOR_TYPE", "Doctor type", "PERSONAL", 1, 0, 140],
  ["COUNCIL_REGISTRATION", "Council registration", "REGISTRATIONS", 1, 0, 150],
];

export async function seedProfileCompletionFields(conn, campusId) {
  for (const [code, label, section, doctorOnly, counts, order] of FIELDS) {
    await conn.execute(
      "INSERT IGNORE INTO profile_completion_fields (campus_id, field_code, label, section, doctor_only, counts, level_no, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [campusId, code, label, section, doctorOnly, counts, counts, order], // a field that counted by default is a Level 1 field (migration 0066)
    );
  }
}
