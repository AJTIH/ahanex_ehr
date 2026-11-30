import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only (OP visits, token counters, visit payments). Every write takes the caller's transaction connection as its last argument.
// Visits and payments are never updated or deleted here: a mistake is corrected by a later reversal (the billing plan), not by an edit.

const isoDate = (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10));
const hhmm = (value) => (value == null ? null : String(value).slice(0, 5));

// Locks one doctor-session-day so bookings of it queue up: ONE atomic upsert creates the counter row or takes its exclusive lock, and the lock
// is held until the caller's transaction ends. Inside the lock the service reads the live tokens and takes the lowest free number, so two
// receptionists never get the same token, and a refusal that rolls back leaves nothing behind. (last_token only counts how many times the
// day was locked; the tokens themselves are read from the live visits, so a cancelled visit's token is free again.)
export async function lockSessionDay({ doctorId, visitDate, sessionId }, conn = db) {
  await conn.execute(
    `INSERT INTO op_token_counters (doctor_id, visit_date, session_id, last_token) VALUES (?, ?, ?, 1)
     ON DUPLICATE KEY UPDATE last_token = last_token + 1`,
    [doctorId, visitDate, sessionId],
  );
}

// The tokens held by live (not cancelled) visits of one session, as numbers.
export async function liveTokens({ doctorId, visitDate, sessionId }, conn = db) {
  const [rows] = await conn.execute(
    "SELECT token_no FROM op_visits WHERE doctor_id = ? AND visit_date = ? AND session_id = ? AND status <> 'CANCELLED' AND token_no IS NOT NULL LIMIT 1000",
    [doctorId, visitDate, sessionId],
  );
  return rows.map((r) => Number(r.token_no));
}

// The live tokens of every session of a doctor's day: { [sessionId]: [token, ...] }. Read only (for the form).
export async function liveTokensByDay({ doctorId, visitDate }, conn = db) {
  const [rows] = await conn.execute(
    "SELECT session_id, token_no FROM op_visits WHERE doctor_id = ? AND visit_date = ? AND status <> 'CANCELLED' AND token_no IS NOT NULL LIMIT 2000",
    [doctorId, visitDate],
  );
  const bySession = {};
  for (const r of rows) (bySession[Number(r.session_id)] ??= []).push(Number(r.token_no));
  return bySession;
}

// The slots held by live visits on a date, as "HH:MM". A cancelled visit's slot is free again (the unique key ignores cancelled visits).
export async function takenSlots({ doctorId, visitDate }, conn = db) {
  const [rows] = await conn.execute(
    "SELECT slot_start FROM op_visits WHERE doctor_id = ? AND visit_date = ? AND slot_start IS NOT NULL AND status <> 'CANCELLED' LIMIT 500",
    [doctorId, visitDate],
  );
  return rows.map((r) => hhmm(r.slot_start));
}

// What the fee rules need to know about the patient's earlier visits: whether there is any, and the date of the latest one with this doctor.
export async function priorVisits({ patientId, doctorId, beforeOrOn }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT COUNT(*) AS n, MAX(CASE WHEN doctor_id = ? THEN visit_date END) AS last_with_doctor
       FROM op_visits WHERE patient_id = ? AND status <> 'CANCELLED' AND visit_date <= ?`,
    [doctorId, patientId, beforeOrOn],
  );
  return { any: Number(rows[0].n) > 0, lastWithDoctor: rows[0].last_with_doctor ? isoDate(rows[0].last_with_doctor) : null };
}

export async function insertVisit(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO op_visits (campus_id, visit_no, patient_id, doctor_id, visit_date, session_id, booking_mode, token_no, slot_start, slot_end,
                            visit_type, category_id, registration_fee, consultation_fee, total_amount, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.visitNo, d.patientId, d.doctorId, d.visitDate, d.sessionId, d.bookingMode, d.tokenNo ?? null, d.slotStart ?? null, d.slotEnd ?? null,
      d.visitType, d.categoryId, d.registrationFee, d.consultationFee, d.totalAmount, d.createdBy],
  );
  return Number(result.insertId);
}

export async function insertPayment(d, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO visit_payments (campus_id, visit_id, receipt_no, amount, mode, reference, received_by) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [d.campusId, d.visitId, d.receiptNo, d.amount, d.mode, d.reference ?? null, d.receivedBy],
  );
  return Number(result.insertId);
}

const VISIT_COLUMNS = `v.id, v.campus_id, v.visit_no, v.patient_id, v.doctor_id, d.full_name AS doctor_name, v.visit_date, v.session_id, s.name AS session_name,
       v.booking_mode, v.token_no, v.slot_start, v.slot_end, v.visit_type, v.registration_fee, v.consultation_fee, v.total_amount, v.status, v.created_at,
       v.cancelled_at, v.cancel_reason,
       COALESCE((SELECT SUM(p.amount) FROM visit_payments p WHERE p.visit_id = v.id), 0) AS paid_amount,
       COALESCE((SELECT SUM(f.amount) FROM visit_refunds f WHERE f.visit_id = v.id), 0) AS refunded_amount`;
const VISIT_FROM = "FROM op_visits v JOIN doctors d ON d.id = v.doctor_id JOIN consultation_sessions s ON s.id = v.session_id";

export function mapVisit(r) {
  return {
    id: Number(r.id),
    campusId: Number(r.campus_id),
    visitNo: r.visit_no,
    patientId: Number(r.patient_id),
    doctorId: Number(r.doctor_id),
    doctorName: r.doctor_name,
    visitDate: isoDate(r.visit_date),
    sessionId: Number(r.session_id),
    sessionName: r.session_name,
    bookingMode: r.booking_mode,
    tokenNo: r.token_no == null ? null : Number(r.token_no),
    slotStart: hhmm(r.slot_start),
    slotEnd: hhmm(r.slot_end),
    visitType: r.visit_type,
    registrationFee: String(r.registration_fee),
    consultationFee: String(r.consultation_fee),
    totalAmount: String(r.total_amount),
    paidAmount: String(r.paid_amount),
    refundedAmount: String(r.refunded_amount),
    status: r.status,
    cancelledAt: r.cancelled_at ? (r.cancelled_at instanceof Date ? r.cancelled_at.toISOString() : String(r.cancelled_at)) : null,
    cancelReason: r.cancel_reason ?? null,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  };
}

export async function getVisit(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${VISIT_COLUMNS} ${VISIT_FROM} WHERE v.id = ? LIMIT 1`, [id]);
  return rows[0] ? mapVisit(rows[0]) : null;
}

// Takes the visit's row lock so payments and a cancellation of the same visit run one after another. Called before the visit is read for a
// balance or refund; the lock is released when the transaction ends.
export async function lockVisit(id, conn = db) {
  await conn.execute("SELECT id FROM op_visits WHERE id = ? FOR UPDATE", [id]);
}

// A patient's visits, newest first. Bounded.
export async function listPatientVisits(patientId, { limit = 50 } = {}, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${VISIT_COLUMNS} ${VISIT_FROM} WHERE v.patient_id = ? ORDER BY v.visit_date DESC, v.id DESC LIMIT ${Math.min(Math.max(Number(limit) || 50, 1), 200)}`,
    [patientId],
  );
  return rows.map(mapVisit);
}

// Every visit of one campus on one day (the desk's "today" list), newest first, with who the patient is. Bounded.
export async function listVisitsOn(campusId, visitDate, { limit = 300 } = {}, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${VISIT_COLUMNS}, pt.uhid AS patient_uhid, pt.full_name AS patient_name, pt.mobile_no AS patient_mobile
       ${VISIT_FROM} JOIN patients pt ON pt.id = v.patient_id
      WHERE v.campus_id = ? AND v.visit_date = ? ORDER BY v.id DESC LIMIT ${Math.min(Math.max(Number(limit) || 300, 1), 500)}`,
    [campusId, visitDate],
  );
  return rows.map((r) => ({ ...mapVisit(r), patientUhid: r.patient_uhid, patientName: r.patient_name, patientMobile: r.patient_mobile }));
}

export async function listPayments(visitId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT id, receipt_no, amount, mode, reference, received_at, received_by FROM visit_payments WHERE visit_id = ? ORDER BY id LIMIT 50",
    [visitId],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    receiptNo: r.receipt_no,
    amount: String(r.amount),
    mode: r.mode,
    reference: r.reference,
    receivedAt: r.received_at instanceof Date ? r.received_at.toISOString() : String(r.received_at),
  }));
}

// Cancels a booked visit: the status changes and who / when / why is kept; the token and the slot become free (the live keys ignore it).
// Returns false when the visit was no longer BOOKED (someone else cancelled it first).
export async function markCancelled({ id, userId, reason }, conn = db) {
  const [result] = await conn.execute(
    "UPDATE op_visits SET status = 'CANCELLED', cancelled_at = CURRENT_TIMESTAMP(3), cancelled_by = ?, cancel_reason = ? WHERE id = ? AND status = 'BOOKED'",
    [userId, reason, id],
  );
  return result.affectedRows === 1;
}

// The doctor completed the consultation: BOOKED becomes COMPLETED (a completed visit can no longer be cancelled). false = it was not BOOKED.
export async function markCompleted(id, conn = db) {
  const [result] = await conn.execute("UPDATE op_visits SET status = 'COMPLETED' WHERE id = ? AND status = 'BOOKED'", [id]);
  return result.affectedRows === 1;
}

export async function insertRefund(d, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO visit_refunds (campus_id, visit_id, refund_no, amount, mode, reference, reason, refunded_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [d.campusId, d.visitId, d.refundNo, d.amount, d.mode, d.reference ?? null, d.reason, d.refundedBy],
  );
  return Number(result.insertId);
}

export async function listRefunds(visitId, conn = db) {
  const [rows] = await conn.execute("SELECT id, refund_no, amount, mode, reference, reason, refunded_at FROM visit_refunds WHERE visit_id = ? ORDER BY id LIMIT 20", [visitId]);
  return rows.map((r) => ({
    id: Number(r.id),
    refundNo: r.refund_no,
    amount: String(r.amount),
    mode: r.mode,
    reference: r.reference,
    reason: r.reason,
    refundedAt: r.refunded_at instanceof Date ? r.refunded_at.toISOString() : String(r.refunded_at),
  }));
}
