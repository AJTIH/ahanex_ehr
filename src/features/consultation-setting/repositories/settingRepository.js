import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only (sessions, doctor schedules, consultation settings). Every write takes the caller's transaction connection last.

const hhmmss = (value) => String(value).slice(0, 8);

const mapSession = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  code: r.code,
  name: r.name,
  startTime: hhmmss(r.start_time),
  endTime: hhmmss(r.end_time),
  isActive: Boolean(Number(r.is_active)),
});

export async function listSessions(campusId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT id, campus_id, code, name, start_time, end_time, is_active FROM consultation_sessions WHERE campus_id = ? ORDER BY start_time, id LIMIT 50",
    [campusId],
  );
  return rows.map(mapSession);
}

export async function getSession(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, code, name, start_time, end_time, is_active FROM consultation_sessions WHERE id = ? LIMIT 1", [id]);
  return rows[0] ? mapSession(rows[0]) : null;
}

export async function findSessionByName(campusId, name, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM consultation_sessions WHERE campus_id = ? AND name = ? LIMIT 1", [campusId, name]);
  return rows[0] ? Number(rows[0].id) : null;
}

export async function insertSession(d, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO consultation_sessions (campus_id, code, name, start_time, end_time, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [d.campusId, d.code, d.name, d.startTime, d.endTime, d.isActive ? 1 : 0, d.createdBy],
  );
  return Number(result.insertId);
}

export async function updateSession(id, d, conn = db) {
  await conn.execute("UPDATE consultation_sessions SET name = ?, start_time = ?, end_time = ?, is_active = ?, updated_by = ? WHERE id = ?", [
    d.name,
    d.startTime,
    d.endTime,
    d.isActive ? 1 : 0,
    d.updatedBy,
    id,
  ]);
}

const mapSchedule = (r) => ({
  id: Number(r.id),
  doctorId: Number(r.doctor_id),
  weekday: Number(r.weekday),
  sessionId: Number(r.session_id),
  mode: r.booking_mode,
  maxTokens: r.max_tokens == null ? null : Number(r.max_tokens),
  slotMinutes: r.slot_minutes == null ? null : Number(r.slot_minutes),
  isActive: Boolean(Number(r.is_active)),
});

// A doctor's schedule rows (at most 7 days x the sessions of the day).
export async function listSchedules(doctorId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT id, doctor_id, weekday, session_id, booking_mode, max_tokens, slot_minutes, is_active FROM doctor_schedules WHERE doctor_id = ? LIMIT 200",
    [doctorId],
  );
  return rows.map(mapSchedule);
}

// Adds the row or changes the one for that doctor, weekday and session. `isActive` false keeps the row but takes the day off.
export async function upsertSchedule(d, conn = db) {
  await conn.execute(
    `INSERT INTO doctor_schedules (doctor_id, weekday, session_id, booking_mode, max_tokens, slot_minutes, is_active, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE booking_mode = VALUES(booking_mode), max_tokens = VALUES(max_tokens), slot_minutes = VALUES(slot_minutes),
                             is_active = VALUES(is_active), updated_by = VALUES(updated_by)`,
    [d.doctorId, d.weekday, d.sessionId, d.mode, d.maxTokens ?? null, d.slotMinutes ?? null, d.isActive ? 1 : 0, d.userId, d.userId],
  );
}

export async function deactivateSchedule(id, userId, conn = db) {
  await conn.execute("UPDATE doctor_schedules SET is_active = 0, updated_by = ? WHERE id = ?", [userId, id]);
}

// Which doctors have at least one active day (for the doctor picker's hint).
export async function listDoctorsWithSchedule(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT DISTINCT s.doctor_id FROM doctor_schedules s JOIN doctors d ON d.id = s.doctor_id WHERE d.campus_id = ? AND s.is_active = 1 LIMIT 500`,
    [campusId],
  );
  return rows.map((r) => Number(r.doctor_id));
}

export async function getSettings(campusId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT free_revisit_days, book_ahead_days, allow_over_limit FROM consultation_settings WHERE campus_id = ? LIMIT 1",
    [campusId],
  );
  const r = rows[0];
  return r
    ? { freeRevisitDays: Number(r.free_revisit_days), bookAheadDays: Number(r.book_ahead_days), allowOverLimit: Boolean(Number(r.allow_over_limit)) }
    : { freeRevisitDays: 0, bookAheadDays: 0, allowOverLimit: false };
}

export async function upsertSettings({ campusId, freeRevisitDays, bookAheadDays, allowOverLimit, userId }, conn = db) {
  await conn.execute(
    `INSERT INTO consultation_settings (campus_id, free_revisit_days, book_ahead_days, allow_over_limit, updated_by) VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE free_revisit_days = VALUES(free_revisit_days), book_ahead_days = VALUES(book_ahead_days),
                             allow_over_limit = VALUES(allow_over_limit), updated_by = VALUES(updated_by)`,
    [campusId, freeRevisitDays, bookAheadDays, allowOverLimit ? 1 : 0, userId],
  );
}
