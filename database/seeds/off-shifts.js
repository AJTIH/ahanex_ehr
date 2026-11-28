// The two off-day duty codes of the duty roster: a weekly off and a night off (shift kinds WEEKLY_OFF and OTHER_OFF of migration 0052).
// The 93 shifts imported from the legacy system are all WORK shifts (day and night), so without these two a roster cannot say "off".
// Same codes and names as the leave types WO and NO (database/seeds/leave-masters.js). Loaded by database/seed.js.
//
// Idempotent: a code that already exists in the campus is left exactly as it is (an edit made on the Shifts screen is never overwritten).
// Only when this run CREATES a code is it also approved for every active department (department_shifts, the matrix a head may roster from),
// because an off day applies everywhere; a later run never re-approves it, so a department removed from the matrix on the Shifts screen stays removed.

// [code, name, kind]
export const OFF_SHIFTS = [
  ["WO", "Weekly off", "WEEKLY_OFF"],
  ["NO", "Night off", "OTHER_OFF"],
];

export async function seedOffShifts(conn, campusId) {
  for (const [code, name, kind] of OFF_SHIFTS) {
    const [result] = await conn.execute("INSERT IGNORE INTO shifts (campus_id, code, name, kind) VALUES (?, ?, ?, ?)", [campusId, code, name, kind]);
    if (result.affectedRows === 0) continue; // exists already: leave it and its matrix alone
    await conn.execute(
      `INSERT IGNORE INTO department_shifts (department_id, shift_id)
       SELECT d.id, ? FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE o.campus_id = ? AND d.is_active = 1`,
      [result.insertId, campusId],
    );
  }
}
