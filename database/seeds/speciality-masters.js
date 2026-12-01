// The starting specialities (clinical departments) and specializations (kinds of doctor). Loaded by database/seed.js; idempotent: a row
// whose code or name already exists for the campus is left as it is.

// [code, name]
export const SPECIALITIES = [
  ["GENMED", "General Medicine"],
  ["SURGERY", "Surgery"],
  ["ORTHO", "Orthopaedics"],
];

// [code, name]
// [code, name, specialityCode]
export const SPECIALIZATIONS = [
  ["PHYSICIAN", "Physician", "GENMED"],
  ["SURGEON", "Surgeon", "SURGERY"],
];

export async function seedSpecialityMasters(conn, campusId) {
  for (const [code, name] of SPECIALITIES) await conn.execute("INSERT IGNORE INTO specialities (campus_id, code, name) VALUES (?, ?, ?)", [campusId, code, name]);
  for (const [code, name, specialityCode] of SPECIALIZATIONS) {
    await conn.execute(
      "INSERT IGNORE INTO doctor_specializations (campus_id, speciality_id, code, name) SELECT ?, id, ?, ? FROM specialities WHERE campus_id = ? AND code = ?",
      [campusId, code, name, campusId, specialityCode],
    );
  }
}
