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

// A token or slot is held by a live visit or by a BOOKED appointment (op_appointments, the Appointment screen's reservations): both are read
// here so one token or slot never goes to two people. A cancelled visit or appointment holds nothing.

// The tokens held by live visits and booked appointments of one session, as numbers.
export async function liveTokens({ doctorId, visitDate, sessionId }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT token_no FROM op_visits WHERE doctor_id = ? AND visit_date = ? AND session_id = ? AND status <> 'CANCELLED' AND token_no IS NOT NULL
     UNION ALL
     SELECT token_no FROM op_appointments WHERE doctor_id = ? AND appointment_date = ? AND session_id = ? AND status = 'BOOKED' AND token_no IS NOT NULL
     LIMIT 1000`,
    [doctorId, visitDate, sessionId, doctorId, visitDate, sessionId],
  );
  return rows.map((r) => Number(r.token_no));
}

// The live tokens of every session of a doctor's day: { [sessionId]: [token, ...] }. Read only (for the form).
export async function liveTokensByDay({ doctorId, visitDate }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT session_id, token_no FROM op_visits WHERE doctor_id = ? AND visit_date = ? AND status <> 'CANCELLED' AND token_no IS NOT NULL
     UNION ALL
     SELECT session_id, token_no FROM op_appointments WHERE doctor_id = ? AND appointment_date = ? AND status = 'BOOKED' AND token_no IS NOT NULL
     LIMIT 2000`,
    [doctorId, visitDate, doctorId, visitDate],
  );
  const bySession = {};
  for (const r of rows) (bySession[Number(r.session_id)] ??= []).push(Number(r.token_no));
  return bySession;
}

// Who holds the tokens and slots of a doctor's day, from live visits and booked appointments:
//   { tokens: { [sessionId]: { [tokenNo]: holder } }, slots: { "HH:MM": holder } }
//   holder: { kind: "VISIT" | "APPOINTMENT", visitId, appointmentId, uhid (null for a person not registered), name, mobileNo }
// For the Appointment screen, which shows it only to a user who may view patients. Read only.
export async function holdersByDay({ doctorId, visitDate }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT 'VISIT' AS kind, v.id AS visit_id, NULL AS appointment_id, v.session_id, v.token_no, v.slot_start, p.uhid AS uhid, p.full_name AS name, p.mobile_no AS mobile_no
       FROM op_visits v JOIN patients p ON p.id = v.patient_id
      WHERE v.doctor_id = ? AND v.visit_date = ? AND v.status <> 'CANCELLED'
     UNION ALL
     SELECT 'APPOINTMENT', NULL, a.id, a.session_id, a.token_no, a.slot_start, p.uhid, a.person_name, a.mobile_no
       FROM op_appointments a LEFT JOIN patients p ON p.id = a.patient_id
      WHERE a.doctor_id = ? AND a.appointment_date = ? AND a.status = 'BOOKED'
     LIMIT 2000`,
    [doctorId, visitDate, doctorId, visitDate],
  );
  const tokens = {};
  const slots = {};
  for (const r of rows) {
    const holder = { kind: r.kind, visitId: r.visit_id == null ? null : Number(r.visit_id), appointmentId: r.appointment_id == null ? null : Number(r.appointment_id), uhid: r.uhid ?? null, name: r.name, mobileNo: r.mobile_no };
    if (r.token_no != null) (tokens[Number(r.session_id)] ??= {})[Number(r.token_no)] = holder;
    if (r.slot_start != null) slots[hhmm(r.slot_start)] = holder;
  }
  return { tokens, slots };
}

// Changes the token number of a BOOKED visit (the queue number only: fees, payments and the visit number stay). Returns false when it is no longer booked.
export async function setVisitToken({ id, tokenNo }, conn = db) {
  const [result] = await conn.execute("UPDATE op_visits SET token_no = ? WHERE id = ? AND status = 'BOOKED' AND booking_mode = 'TOKEN'", [tokenNo, id]);
  return result.affectedRows === 1;
}

// Changes the time of a BOOKED visit that works by time slot (only the time: fees, payments and the visit number stay).
export async function setVisitSlot({ id, slotStart, slotEnd }, conn = db) {
  const [result] = await conn.execute("UPDATE op_visits SET slot_start = ?, slot_end = ? WHERE id = ? AND status = 'BOOKED' AND booking_mode = 'SLOT'", [slotStart, slotEnd, id]);
  return result.affectedRows === 1;
}

// ---- Appointments (op_appointments): a token or slot held for a person who is not registered or has not visited yet.

export async function insertAppointment(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO op_appointments (campus_id, doctor_id, appointment_date, session_id, booking_mode, token_no, slot_start, slot_end, patient_id, person_name, mobile_no, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.doctorId, d.appointmentDate, d.sessionId, d.bookingMode, d.tokenNo ?? null, d.slotStart ?? null, d.slotEnd ?? null, d.patientId ?? null, d.personName, d.mobileNo, d.createdBy],
  );
  return Number(result.insertId);
}

export async function getAppointment(id, conn = db) {
  const [rows] = await conn.execute(
    `SELECT id, campus_id, doctor_id, appointment_date, session_id, booking_mode, token_no, slot_start, status FROM op_appointments WHERE id = ? LIMIT 1`,
    [id],
  );
  const r = rows[0];
  if (!r) return null;
  return { id: Number(r.id), campusId: Number(r.campus_id), doctorId: Number(r.doctor_id), appointmentDate: isoDate(r.appointment_date), sessionId: Number(r.session_id), bookingMode: r.booking_mode, tokenNo: r.token_no == null ? null : Number(r.token_no), slotStart: hhmm(r.slot_start), status: r.status };
}

// Locks the row so a cancellation and a check-in of one appointment queue up.
export async function lockAppointment(id, conn = db) {
  await conn.execute("SELECT id FROM op_appointments WHERE id = ? FOR UPDATE", [id]);
}

// Locks several appointments (in id order, so two bulk actions cannot deadlock) and returns them. Missing ids are simply not returned.
export async function lockAppointments(ids, conn = db) {
  if (ids.length === 0) return [];
  const [rows] = await conn.query(
    `SELECT id, campus_id, doctor_id, appointment_date, session_id, booking_mode, token_no, slot_start, slot_end, status, patient_id
       FROM op_appointments WHERE id IN (?) ORDER BY id FOR UPDATE`,
    [ids],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    campusId: Number(r.campus_id),
    doctorId: Number(r.doctor_id),
    appointmentDate: isoDate(r.appointment_date),
    sessionId: Number(r.session_id),
    bookingMode: r.booking_mode,
    tokenNo: r.token_no == null ? null : Number(r.token_no),
    slotStart: hhmm(r.slot_start),
    status: r.status,
    patientId: r.patient_id == null ? null : Number(r.patient_id),
  }));
}

// ---- Check-in: a held appointment becomes a registration or a revisit.

// The held (BOOKED) appointments of one campus on a day, for the check-in list and the "already has an appointment" prompt. `patientId` narrows them
// to one returning patient; `from` makes it every day from that date (for a patient). Bounded.
export async function listHeldAppointments({ campusId, date = null, from = null, patientId = null, limit = 200 }, conn = db) {
  const where = ["a.campus_id = ?", "a.status = 'BOOKED'"];
  const params = [campusId];
  if (date) {
    where.push("a.appointment_date = ?");
    params.push(date);
  }
  if (from) {
    where.push("a.appointment_date >= ?");
    params.push(from);
  }
  if (patientId) {
    where.push("a.patient_id = ?");
    params.push(patientId);
  }
  const [rows] = await conn.execute(
    `SELECT a.id, a.doctor_id, d.full_name AS doctor_name, a.appointment_date, a.session_id, s.name AS session_name, a.booking_mode, a.token_no, a.slot_start, a.slot_end,
            a.patient_id, p.uhid, a.person_name, a.mobile_no
       FROM op_appointments a
       JOIN doctors d ON d.id = a.doctor_id
       JOIN consultation_sessions s ON s.id = a.session_id
       LEFT JOIN patients p ON p.id = a.patient_id
      WHERE ${where.join(" AND ")}
      ORDER BY a.appointment_date, a.doctor_id, a.token_no, a.slot_start LIMIT ${Math.min(Math.max(Number(limit) || 200, 1), 500)}`,
    params,
  );
  return rows.map((r) => ({
    id: Number(r.id),
    doctorId: Number(r.doctor_id),
    doctorName: r.doctor_name,
    visitDate: isoDate(r.appointment_date),
    sessionId: Number(r.session_id),
    sessionName: r.session_name,
    bookingMode: r.booking_mode,
    tokenNo: r.token_no == null ? null : Number(r.token_no),
    slotStart: hhmm(r.slot_start),
    slotEnd: hhmm(r.slot_end),
    patientId: r.patient_id == null ? null : Number(r.patient_id),
    uhid: r.uhid ?? null,
    name: r.person_name,
    mobileNo: r.mobile_no,
  }));
}

// One held appointment of this campus by id, in the shape of the list above, or null.
export async function getHeldAppointment(campusId, id, conn = db) {
  const list = await listHeldAppointments({ campusId, limit: 500 }, conn);
  return list.find((x) => x.id === Number(id)) ?? null;
}

// The first step of a check-in: the appointment stops holding its token or time (status CHECKED_IN), so the visit can take exactly that one inside the
// same transaction. Returns false when it was no longer BOOKED.
export async function markAppointmentCheckedIn(id, conn = db) {
  const [result] = await conn.execute("UPDATE op_appointments SET status = 'CHECKED_IN' WHERE id = ? AND status = 'BOOKED'", [id]);
  return result.affectedRows === 1;
}

// The last step: the visit that was created from the appointment.
export async function setAppointmentVisit({ id, visitId }, conn = db) {
  await conn.execute("UPDATE op_appointments SET visit_id = ? WHERE id = ? AND status = 'CHECKED_IN'", [visitId, id]);
}

// Puts a BOOKED appointment on another token or slot, of the same or another doctor and session (a transfer or a change of token number).
export async function moveAppointment({ id, doctorId, sessionId, bookingMode, tokenNo, slotStart, slotEnd }, conn = db) {
  const [result] = await conn.execute(
    "UPDATE op_appointments SET doctor_id = ?, session_id = ?, booking_mode = ?, token_no = ?, slot_start = ?, slot_end = ? WHERE id = ? AND status = 'BOOKED'",
    [doctorId, sessionId, bookingMode, tokenNo ?? null, slotStart ?? null, slotEnd ?? null, id],
  );
  return result.affectedRows === 1;
}

// Cancels a BOOKED appointment: its token or slot is free again at once. Returns false when it was no longer booked.
export async function cancelAppointment({ id, userId, reason }, conn = db) {
  const [result] = await conn.execute(
    "UPDATE op_appointments SET status = 'CANCELLED', cancel_reason = ?, cancelled_by = ?, cancelled_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'BOOKED'",
    [reason, userId, id],
  );
  return result.affectedRows === 1;
}

// The slots held by live visits on a date, as "HH:MM". A cancelled visit's slot is free again (the unique key ignores cancelled visits).
export async function takenSlots({ doctorId, visitDate }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT slot_start FROM op_visits WHERE doctor_id = ? AND visit_date = ? AND slot_start IS NOT NULL AND status <> 'CANCELLED'
     UNION ALL
     SELECT slot_start FROM op_appointments WHERE doctor_id = ? AND appointment_date = ? AND slot_start IS NOT NULL AND status = 'BOOKED'
     LIMIT 500`,
    [doctorId, visitDate, doctorId, visitDate],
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
      d.visitType, d.categoryId ?? null, d.registrationFee, d.consultationFee, d.totalAmount, d.createdBy],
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
    `SELECT ${VISIT_COLUMNS}, pt.uhid AS patient_uhid, pt.full_name AS patient_name, pt.mobile_no AS patient_mobile, bu.display_name AS billed_by_name
       ${VISIT_FROM} JOIN patients pt ON pt.id = v.patient_id LEFT JOIN users bu ON bu.id = v.created_by
      WHERE v.campus_id = ? AND v.visit_date = ? ORDER BY v.id DESC LIMIT ${Math.min(Math.max(Number(limit) || 300, 1), 500)}`,
    [campusId, visitDate],
  );
  return rows.map((r) => ({ ...mapVisit(r), patientUhid: r.patient_uhid, patientName: r.patient_name, patientMobile: r.patient_mobile, billedByName: r.billed_by_name ?? null }));
}

// The visits of one campus between two dates (inclusive), newest first, one page at a time. Filters (all optional): `q` matches the UHID,
// mobile number, patient name or visit number; `billedBy` is the user id who created the visit. `limit` / `offset` are integers from pageWindow().
export async function searchVisits(campusId, { from, to, q = "", billedBy = null, limit, offset }, conn = db) {
  const where = ["v.campus_id = ?", "v.visit_date BETWEEN ? AND ?"];
  const args = [campusId, from, to];
  if (billedBy) {
    where.push("v.created_by = ?");
    args.push(billedBy);
  }
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    where.push("(pt.uhid LIKE ? OR pt.mobile_no LIKE ? OR pt.full_name LIKE ? OR v.visit_no LIKE ?)");
    args.push(like, like, like, like);
  }
  const from_ = `${VISIT_FROM} JOIN patients pt ON pt.id = v.patient_id LEFT JOIN users bu ON bu.id = v.created_by WHERE ${where.join(" AND ")}`;
  const [[count]] = await conn.execute(`SELECT COUNT(*) AS n FROM op_visits v JOIN patients pt ON pt.id = v.patient_id WHERE ${where.join(" AND ")}`, args);
  const [rows] = await conn.execute(
    `SELECT ${VISIT_COLUMNS}, pt.uhid AS patient_uhid, pt.full_name AS patient_name, pt.mobile_no AS patient_mobile, bu.display_name AS billed_by_name
       ${from_} ORDER BY v.visit_date DESC, v.id DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    args,
  );
  return {
    total: Number(count.n),
    rows: rows.map((r) => ({ ...mapVisit(r), patientUhid: r.patient_uhid, patientName: r.patient_name, patientMobile: r.patient_mobile, billedByName: r.billed_by_name ?? null })),
  };
}

// Users who created a visit at the campus (the "Billed by" filter choices), by name.
export async function listBillers(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT DISTINCT u.id, u.display_name FROM op_visits v JOIN users u ON u.id = v.created_by WHERE v.campus_id = ? ORDER BY u.display_name LIMIT 200`,
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), name: r.display_name }));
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
