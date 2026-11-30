// The starting procedure groups, categories and procedures (design_templates/basic_clinic_management_system_requirements.md §3.3).
// The rates are illustrative: Clinic -> Masters -> Procedures changes them. Loaded by database/seed.js; idempotent: a row whose code
// already exists for the campus is left as it is. Foreign keys are found by code, never by id.

// [code, name]
export const PROCEDURE_GROUPS = [["PROC", "Procedures"]];

// [code, name, groupCode]
export const PROCEDURE_CATEGORIES = [
  ["CARDIO", "Cardiology", "PROC"],
  ["NURSING", "Nursing", "PROC"],
  ["MINOR", "Minor procedures", "PROC"],
];

// [code, name, categoryCode, rate, min, max]
export const PROCEDURES = [
  ["ECG", "ECG", "CARDIO", "250.00", "200.00", "300.00"],
  ["NEB", "Nebulization", "NURSING", "150.00", "100.00", "200.00"],
  ["DRESS", "Dressing", "NURSING", "300.00", "200.00", "400.00"],
  ["INJ", "Injection", "NURSING", "100.00", "50.00", "150.00"],
  ["IVINF", "IV Infusion", "NURSING", "350.00", "300.00", "450.00"],
  ["MINPROC", "Minor Procedure", "MINOR", "1000.00", "800.00", "1500.00"],
];

export async function seedProcedureMasters(conn, campusId) {
  for (const [code, name] of PROCEDURE_GROUPS) {
    await conn.execute("INSERT IGNORE INTO procedure_groups (campus_id, code, name) VALUES (?, ?, ?)", [campusId, code, name]);
  }
  for (const [code, name, groupCode] of PROCEDURE_CATEGORIES) {
    await conn.execute(
      "INSERT IGNORE INTO procedure_categories (campus_id, group_id, code, name) SELECT ?, id, ?, ? FROM procedure_groups WHERE campus_id = ? AND code = ?",
      [campusId, code, name, campusId, groupCode],
    );
  }
  for (const [code, name, categoryCode, rate, min, max] of PROCEDURES) {
    await conn.execute(
      `INSERT IGNORE INTO procedures (campus_id, code, name, group_id, category_id, rate, min_amount, max_amount)
       SELECT ?, ?, ?, group_id, id, ?, ?, ? FROM procedure_categories WHERE campus_id = ? AND code = ?`,
      [campusId, code, name, rate, min, max, campusId, categoryCode],
    );
  }
}
