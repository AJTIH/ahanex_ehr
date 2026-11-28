// The leave types and their entitlement rules (HR Policy - TMC Draft 2 pp. 30-39, plus the owner's maternity and conference
// answers). Loaded by database/seed.js for a fresh database; migration 0052 inserts the same rows for the campuses that already
// exist. Idempotent: a row that exists (same code, or same leave type + category) is left as it is, so an edit made on the
// Leave types screen is never overwritten by a later seed run. Keep in step with migrations 0052 and 0073 (year_basis).

// [code, name, is_paid, half_day_allowed, counts_for_weekly_off, gender_restriction, doctors_only, year_basis, exempt_from_day_limits, requires_director]
// (year_basis: migration 0073; the last two: migration 0080 - exempt types are not counted by the day-limit rules, a requires-director type always goes to the Director)
export const LEAVE_TYPES = [
  ["CL", "Casual", 1, 1, 1, "ANY", 0, "COMMON_DATE", 0, 0],
  ["AL", "Annual", 1, 1, 1, "ANY", 0, "SERVICE_YEAR", 0, 0],
  ["SL", "Sick", 1, 1, 1, "ANY", 0, "COMMON_DATE", 0, 0],
  ["LWP", "Leave without pay", 0, 1, 0, "ANY", 0, "COMMON_DATE", 0, 0],
  ["ML", "Maternity", 1, 0, 1, "FEMALE", 0, "COMMON_DATE", 1, 0],
  ["CNFL", "Conference", 1, 0, 1, "ANY", 1, "COMMON_DATE", 1, 0],
  ["WO", "Weekly off", 1, 0, 0, "ANY", 0, "COMMON_DATE", 0, 0],
  ["NFH", "National and festival holiday", 1, 0, 1, "ANY", 0, "COMMON_DATE", 0, 0],
  ["NO", "Night off", 1, 0, 0, "ANY", 0, "COMMON_DATE", 0, 0],
  ["OHP", "One-hour permission", 1, 0, 0, "ANY", 0, "COMMON_DATE", 0, 0],
  ["SLP", "Special leave with pay", 1, 1, 1, "ANY", 0, "COMMON_DATE", 1, 1],
  ["SLW", "Special leave without pay", 0, 1, 0, "ANY", 0, "COMMON_DATE", 1, 1],
  ["ESI", "ESI leave", 1, 0, 1, "ANY", 0, "COMMON_DATE", 1, 1],
  ["CO", "Compensatory off", 1, 1, 1, "ANY", 0, "COMMON_DATE", 0, 0],
];

// [leave type code, category stage, days per year, credit mode, min service months, max balance, lapses at year end, excludes ESI, note]
export const LEAVE_ENTITLEMENTS = [
  ...["NATS", "TRAINEE", "CONTRACT", "PERMANENT", "POST_RETIREMENT"].map((stage) => ["CL", stage, 12, "MONTHLY", 0, null, 1, 0, null]),
  ...["NATS", "TRAINEE", "CONTRACT", "PERMANENT", "POST_RETIREMENT"].map((stage) => ["LWP", stage, 12, "MONTHLY", 0, null, 0, 0, null]),
  ["AL", "PERMANENT", 12, "ON_COMPLETION", 12, 24, 0, 0, null],
  ["AL", "CONTRACT", 12, "ON_COMPLETION", 12, 24, 0, 0, null],
  ["AL", "POST_RETIREMENT", 0, "NONE", 0, null, 0, 0, "Balance at retirement carries forward"],
  ["SL", "PERMANENT", 12, "MONTHLY", 0, null, 1, 1, null],
  ["ML", "PERMANENT", 180, "PER_OCCASION", 0, null, 0, 0, null],
  ["ML", "CONTRACT", 180, "PER_OCCASION", 0, null, 0, 0, null],
  ["CNFL", "PERMANENT", 7, "YEARLY", 0, null, 1, 0, null],
  ["CNFL", "CONTRACT", 7, "YEARLY", 0, null, 1, 0, null],
  // "Allowed - no quota": ESI and the two special leaves are applicable without a balance (migration 0080 adds the same rows for existing campuses).
  ...["ESI", "SLP", "SLW"].flatMap((code) => ["NATS", "TRAINEE", "CONTRACT", "PERMANENT", "POST_RETIREMENT"].map((stage) => [code, stage, 0, "NONE", 0, null, 0, 0, "Allowed - no quota"])),
];

// What a day of each leave shows on the attendance sheets (HR's code list, 2026-11-25; migration 0081 fills the same values for existing campuses):
// [leave type code, full day, half day (worked the rest), half day with no punch]. A type not listed shows its own code. HR can change them on the Leave types screen.
export const LEAVE_TYPE_SHEET_CODES = [
  ["CL", "CL", "HCL", "HDCL"],
  ["AL", "EL", "EL", "EL"],
  ["SL", "SL", "HSL", "HDSL"],
  ["LWP", "LWP", "HD", "HD"],
  ["ML", "ML", null, null],
  ["ESI", "ESI", null, null],
  ["CO", "COFF", null, null],
];

// Needs the employment categories of the campus (seedEmploymentCategories runs first).
export async function seedLeaveMasters(conn, campusId) {
  for (const row of LEAVE_TYPES) {
    await conn.execute(
      "INSERT IGNORE INTO leave_types (campus_id, code, name, is_paid, half_day_allowed, counts_for_weekly_off, gender_restriction, doctors_only, year_basis, exempt_from_day_limits, requires_director) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [campusId, ...row],
    );
  }
  // Only a type whose three codes are all still empty is filled, so an edit made on the Leave types screen is never overwritten by a later seed run.
  for (const [code, full, half, noPunch] of LEAVE_TYPE_SHEET_CODES) {
    await conn.execute(
      "UPDATE leave_types SET attendance_code = ?, half_day_code = ?, half_day_no_punch_code = ? WHERE campus_id = ? AND code = ? AND attendance_code IS NULL AND half_day_code IS NULL AND half_day_no_punch_code IS NULL",
      [full, half, noPunch, campusId, code],
    );
  }
  for (const [code, stage, ...rest] of LEAVE_ENTITLEMENTS) {
    await conn.execute(
      `INSERT IGNORE INTO leave_entitlements (leave_type_id, employment_category_id, days_per_year, credit_mode, min_service_months, max_balance, lapses_at_year_end, excludes_esi, note)
       SELECT lt.id, ec.id, ?, ?, ?, ?, ?, ?, ?
       FROM leave_types lt JOIN employment_categories ec ON ec.campus_id = lt.campus_id AND ec.stage = ?
       WHERE lt.campus_id = ? AND lt.code = ?`,
      [...rest, stage, campusId, code],
    );
  }
}
