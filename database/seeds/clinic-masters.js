// The Clinic module's starting lookup lists (doc/plan/plan-patient-registration.md, decision D5: the categories are a
// proposal until the clinic confirms them). Loaded by database/seed.js; idempotent: a row whose code or name already
// exists for the campus is left as it is.

// [code, name]
export const PATIENT_CATEGORIES = [
  ["GENERAL", "General"],
  ["SENIOR", "Senior citizen"],
  ["STAFF", "Staff"],
  ["INSURED", "Insured"],
];

// [code, name]
export const RELATIONSHIPS = [
  ["SPOUSE", "Spouse"],
  ["PARENT", "Parent"],
  ["CHILD", "Child"],
  ["SIBLING", "Sibling"],
  ["FRIEND", "Friend"],
  ["OTHER", "Other"],
];

export async function seedClinicMasters(conn, campusId) {
  for (const [table, rows] of [["patient_categories", PATIENT_CATEGORIES], ["relationships", RELATIONSHIPS]]) {
    for (const [code, name] of rows) {
      await conn.execute(`INSERT IGNORE INTO ${table} (campus_id, code, name) VALUES (?, ?, ?)`, [campusId, code, name]);
    }
  }
}
