import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. The diagnoses and prescription lines of a consultation that is IN_PROGRESS are replaced as a whole on each save; once it is
// COMPLETED nothing here changes them, and addenda are insert-only. Lists are bounded (rule 16).
const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const isoTime = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const num = (v) => (v == null ? null : Number(v));

const mapConsultation = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  visitId: Number(r.visit_id),
  patientId: Number(r.patient_id),
  doctorId: Number(r.doctor_id),
  status: r.status,
  chiefComplaint: r.chief_complaint ?? null,
  clinicalNotes: r.clinical_notes ?? null,
  advice: r.advice ?? null,
  followUpDate: isoDate(r.follow_up_date),
  bpSystolic: num(r.bp_systolic),
  bpDiastolic: num(r.bp_diastolic),
  pulse: num(r.pulse),
  temperatureC: num(r.temperature_c),
  spo2: num(r.spo2),
  weightKg: num(r.weight_kg),
  heightCm: num(r.height_cm),
  startedAt: isoTime(r.started_at),
  completedAt: isoTime(r.completed_at),
});

const COLUMNS = `id, campus_id, visit_id, patient_id, doctor_id, status, chief_complaint, clinical_notes, advice, follow_up_date, bp_systolic, bp_diastolic,
       pulse, temperature_c, spo2, weight_kg, height_cm, started_at, completed_at`;

export async function getByVisit(visitId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM consultations WHERE visit_id = ? LIMIT 1`, [visitId]);
  return rows[0] ? mapConsultation(rows[0]) : null;
}

// Locks the consultation for the rest of the transaction (a save, a completion and an addendum queue up here).
export async function getByIdForUpdate(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM consultations WHERE id = ? LIMIT 1 FOR UPDATE`, [id]);
  return rows[0] ? mapConsultation(rows[0]) : null;
}

export async function insertConsultation(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO consultations (campus_id, visit_id, patient_id, doctor_id, created_by) VALUES (?, ?, ?, ?, ?)", [
    d.campusId,
    d.visitId,
    d.patientId,
    d.doctorId,
    d.createdBy,
  ]);
  return Number(result.insertId);
}

export async function updateFields(id, d, userId, conn = db) {
  await conn.execute(
    `UPDATE consultations SET chief_complaint = ?, clinical_notes = ?, advice = ?, follow_up_date = ?, bp_systolic = ?, bp_diastolic = ?, pulse = ?,
            temperature_c = ?, spo2 = ?, weight_kg = ?, height_cm = ?, updated_by = ? WHERE id = ?`,
    [d.chiefComplaint, d.clinicalNotes, d.advice, d.followUpDate, d.bpSystolic, d.bpDiastolic, d.pulse, d.temperatureC, d.spo2, d.weightKg, d.heightCm, userId, id],
  );
}

// Sets COMPLETED only while it is IN_PROGRESS; false = someone completed it first.
export async function markCompleted(id, userId, conn = db) {
  const [result] = await conn.execute(
    "UPDATE consultations SET status = 'COMPLETED', completed_at = UTC_TIMESTAMP(3), completed_by = ?, updated_by = ? WHERE id = ? AND status = 'IN_PROGRESS'",
    [userId, userId, id],
  );
  return result.affectedRows === 1;
}

export async function replaceDiagnoses(consultationId, diagnoses, conn = db) {
  await conn.execute("DELETE FROM consultation_diagnoses WHERE consultation_id = ?", [consultationId]);
  for (const [index, diagnosis] of diagnoses.entries()) {
    await conn.execute("INSERT INTO consultation_diagnoses (consultation_id, line_no, diagnosis) VALUES (?, ?, ?)", [consultationId, index + 1, diagnosis]);
  }
}

export async function replacePrescriptions(consultationId, lines, conn = db) {
  await conn.execute("DELETE FROM consultation_prescriptions WHERE consultation_id = ?", [consultationId]);
  for (const [index, l] of lines.entries()) {
    await conn.execute(
      `INSERT INTO consultation_prescriptions (consultation_id, line_no, item_id, medicine_name, dose, frequency, duration, quantity, instructions)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [consultationId, index + 1, l.itemId, l.medicineName, l.dose, l.frequency, l.duration, l.quantity, l.instructions],
    );
  }
}

export async function listDiagnoses(consultationId, conn = db) {
  const [rows] = await conn.execute("SELECT diagnosis FROM consultation_diagnoses WHERE consultation_id = ? ORDER BY line_no LIMIT 50", [consultationId]);
  return rows.map((r) => r.diagnosis);
}

export async function listPrescriptions(consultationId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT item_id, medicine_name, dose, frequency, duration, quantity, instructions FROM consultation_prescriptions WHERE consultation_id = ? ORDER BY line_no LIMIT 100`,
    [consultationId],
  );
  return rows.map((r) => ({
    itemId: r.item_id == null ? null : Number(r.item_id),
    medicineName: r.medicine_name,
    dose: r.dose ?? null,
    frequency: r.frequency ?? null,
    duration: r.duration ?? null,
    quantity: num(r.quantity),
    instructions: r.instructions ?? null,
  }));
}

export async function insertAddendum(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO consultation_addenda (consultation_id, note, created_by) VALUES (?, ?, ?)", [d.consultationId, d.note, d.createdBy]);
  return Number(result.insertId);
}

export async function listAddenda(consultationId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, a.note, a.created_at, u.display_name AS created_by_name
       FROM consultation_addenda a LEFT JOIN users u ON u.id = a.created_by
      WHERE a.consultation_id = ? ORDER BY a.id LIMIT 200`,
    [consultationId],
  );
  return rows.map((r) => ({ id: Number(r.id), note: r.note, createdAt: isoTime(r.created_at), createdByName: r.created_by_name ?? null }));
}

// The visits of one day with where the consultation stands (no consultation yet = WAITING), in the order the doctor sees them: by session
// start, then token or slot. `doctorId` null = every doctor of the campus. Cancelled visits are left out. Bounded.
export async function listQueue(campusId, visitDate, doctorId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT v.id AS visit_id, v.visit_no, v.visit_type, v.token_no, v.slot_start, v.status AS visit_status, s.name AS session_name,
            p.id AS patient_id, p.uhid, p.full_name, p.gender, p.date_of_birth, d.id AS doctor_id, d.full_name AS doctor_name,
            c.id AS consultation_id, c.status AS consultation_status
       FROM op_visits v
       JOIN patients p ON p.id = v.patient_id
       JOIN doctors d ON d.id = v.doctor_id
       JOIN consultation_sessions s ON s.id = v.session_id
       LEFT JOIN consultations c ON c.visit_id = v.id
      WHERE v.campus_id = ? AND v.visit_date = ? AND v.status <> 'CANCELLED' ${doctorId ? "AND v.doctor_id = ?" : ""}
      ORDER BY s.start_time, COALESCE(v.token_no, 0), v.slot_start, v.id LIMIT 300`,
    doctorId ? [campusId, visitDate, doctorId] : [campusId, visitDate],
  );
  return rows.map((r) => ({
    visitId: Number(r.visit_id),
    visitNo: r.visit_no,
    visitType: r.visit_type,
    tokenNo: r.token_no == null ? null : Number(r.token_no),
    slotStart: r.slot_start == null ? null : String(r.slot_start).slice(0, 5),
    sessionName: r.session_name,
    patientId: Number(r.patient_id),
    uhid: r.uhid,
    patientName: r.full_name,
    gender: r.gender,
    dateOfBirth: isoDate(r.date_of_birth),
    doctorId: Number(r.doctor_id),
    doctorName: r.doctor_name,
    consultationId: r.consultation_id == null ? null : Number(r.consultation_id),
    status: r.consultation_status ?? "WAITING",
  }));
}

// A patient's completed consultations, newest first, each with its diagnoses on one line. Bounded.
export async function listHistory(patientId, { excludeVisitId = 0, limit = 8 } = {}, conn = db) {
  const [rows] = await conn.execute(
    `SELECT c.id, c.visit_id, v.visit_no, v.visit_date, d.full_name AS doctor_name, c.chief_complaint, c.follow_up_date,
            (SELECT GROUP_CONCAT(x.diagnosis ORDER BY x.line_no SEPARATOR '; ') FROM consultation_diagnoses x WHERE x.consultation_id = c.id) AS diagnoses,
            (SELECT COUNT(*) FROM consultation_prescriptions y WHERE y.consultation_id = c.id) AS rx_count
       FROM consultations c
       JOIN op_visits v ON v.id = c.visit_id
       JOIN doctors d ON d.id = c.doctor_id
      WHERE c.patient_id = ? AND c.status = 'COMPLETED' AND c.visit_id <> ?
      ORDER BY v.visit_date DESC, c.id DESC LIMIT ${Math.min(Math.max(Number(limit) || 8, 1), 50)}`,
    [patientId, excludeVisitId],
  );
  return rows.map((r) => ({
    consultationId: Number(r.id),
    visitId: Number(r.visit_id),
    visitNo: r.visit_no,
    visitDate: isoDate(r.visit_date),
    doctorName: r.doctor_name,
    chiefComplaint: r.chief_complaint ?? null,
    diagnoses: r.diagnoses ?? null,
    followUpDate: isoDate(r.follow_up_date),
    prescriptionCount: Number(r.rx_count),
  }));
}
