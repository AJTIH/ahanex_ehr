// The starting consultation sessions and settings (doc/plan/design-clinic-consultation-registration.md). The times are proposals:
// Clinic -> Masters -> Consultation settings changes them. Loaded by database/seed.js; idempotent: a session that already exists
// (same code) and a settings row that already exists are left as they are.

// [code, name, start, end]
export const DEFAULT_SESSIONS = [
  ["MORNING", "Morning", "09:00:00", "13:00:00"],
  ["EVENING", "Evening", "17:00:00", "20:00:00"],
];

export async function seedConsultationDefaults(conn, campusId) {
  for (const [code, name, start, end] of DEFAULT_SESSIONS) {
    await conn.execute("INSERT IGNORE INTO consultation_sessions (campus_id, code, name, start_time, end_time) VALUES (?, ?, ?, ?, ?)", [campusId, code, name, start, end]);
  }
  await conn.execute("INSERT IGNORE INTO consultation_settings (campus_id) VALUES (?)", [campusId]);
}
