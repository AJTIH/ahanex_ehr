// The three earn types carried over from InteliQo (hrm_earning_type): Fixed wages and Earnings are earnings, Deductions is a deduction.
// Loaded by database/seed.js for a fresh database; migration 0072 inserts the same rows for the campuses that already exist.
// Idempotent: a row that exists (same name) is left as it is, so an edit made on the Earn types screen is never overwritten by a later seed run.

// [name, kind]
export const EARN_TYPES = [
  ["Fixed wages", "EARNING"],
  ["Earnings", "EARNING"],
  ["Deductions", "DEDUCTION"],
];

export async function seedEarnTypes(conn, campusId) {
  for (const [name, kind] of EARN_TYPES) {
    await conn.execute("INSERT IGNORE INTO earn_types (campus_id, name, kind) VALUES (?, ?, ?)", [campusId, name, kind]);
  }
}
