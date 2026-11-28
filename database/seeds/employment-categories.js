// The employment categories of HR Policy - TMC (Draft 2, final): Apprentice - NATS, Trainee, Contract, Permanent and
// Post-retirement contract. Loaded by database/seed.js for a fresh database; migration 0043 inserts the same rows for the
// campuses that already exist. Idempotent: a category that exists (same name) is left as it is, so an edit made on the
// Categories screen is never overwritten by a later seed run.

// [name, stage, term months, max total months, has probation, PF/ESI eligible]
export const EMPLOYMENT_CATEGORIES = [
  ["Apprentice - NATS", "NATS", 12, null, 0, 0],
  ["Trainee", "TRAINEE", 12, null, 0, 0],
  ["Contract", "CONTRACT", 12, null, 1, 1],
  ["Permanent", "PERMANENT", null, null, 1, 1],
  ["Post-retirement contract", "POST_RETIREMENT", 6, 36, 0, 1],
];

export async function seedEmploymentCategories(conn, campusId) {
  for (const row of EMPLOYMENT_CATEGORIES) {
    await conn.execute(
      "INSERT IGNORE INTO employment_categories (campus_id, name, stage, term_months, max_total_months, has_probation, is_pf_esi_eligible) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [campusId, ...row],
    );
  }
}
