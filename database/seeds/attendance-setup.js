// The per-campus attendance rows that the migrations create only for the campuses that already exist when they run (migration 0075 the punch sync state,
// migration 0076 the Default attendance rule). On a NEW database the campus is created by database/seed.js AFTER the migrations, so without this step a fresh
// install has neither: the punch sync fails with "There is no attendance sync state for this campus" and every attendance screen with "There is no active
// default attendance rule". Loaded by database/seed.js.
//
// Idempotent: INSERT IGNORE on each unique key (campus; campus + code) leaves an existing row exactly as it is, so a value edited on the Punch sync or Attendance rules
// screens is never overwritten. The sync state starts OFF with its first import day 1 October 2026 (as in the migration; HR switches it on). The Default rule has the
// table defaults (grace 30 minutes a day / 90 a month, half-day penalty, no early tolerance, 2 days to regularise ...); its grace pair still follows the HR policy
// settings when they hold valid numbers, exactly as the migration does.

export async function seedAttendanceSetup(conn, campusId) {
  await conn.execute("INSERT IGNORE INTO attendance_sync_state (campus_id, start_date) VALUES (?, '2026-10-01')", [campusId]);
  await conn.execute(
    `INSERT IGNORE INTO attendance_rules (campus_id, code, name, late_grace_day_minutes, late_grace_month_minutes)
     SELECT ?, 'DEFAULT', 'Default (all organizations)',
            IF(d.setting_value REGEXP '^[0-9]{1,3}$' AND CAST(d.setting_value AS UNSIGNED) <= 240 AND CAST(d.setting_value AS UNSIGNED) <= IF(m.setting_value REGEXP '^[0-9]{1,4}$', CAST(m.setting_value AS UNSIGNED), 90), CAST(d.setting_value AS UNSIGNED), 30),
            IF(m.setting_value REGEXP '^[0-9]{1,4}$' AND CAST(m.setting_value AS UNSIGNED) <= 2400 AND CAST(m.setting_value AS UNSIGNED) >= IF(d.setting_value REGEXP '^[0-9]{1,3}$', CAST(d.setting_value AS UNSIGNED), 30), CAST(m.setting_value AS UNSIGNED), 90)
       FROM (SELECT 1) one
       LEFT JOIN app_settings d ON d.setting_key = 'hr.grace_day_max_minutes'
       LEFT JOIN app_settings m ON m.setting_key = 'hr.grace_month_minutes'`,
    [campusId],
  );
}
