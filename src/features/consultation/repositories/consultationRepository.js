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

// `kind`: "PROCEDURE" or "INVESTIGATION"; each kind keeps its own lines (one is replaced without touching the other).
export async function replaceProcedures(consultationId, kind, lines, conn = db) {
  await conn.execute("DELETE FROM consultation_procedures WHERE consultation_id = ? AND kind = ?", [consultationId, kind]);
  for (const [index, l] of lines.entries()) {
    await conn.execute("INSERT INTO consultation_procedures (consultation_id, kind, line_no, procedure_id, schedule, sessions, instructions) VALUES (?, ?, ?, ?, ?, ?, ?)", [
      consultationId,
      kind,
      index + 1,
      l.procedureId,
      l.schedule,
      l.sessions,
      l.instructions,
    ]);
  }
}

export async function listProcedures(consultationId, kind = "PROCEDURE", conn = db) {
  const [rows] = await conn.execute(
    `SELECT cp.procedure_id, p.code, p.name, cp.schedule, cp.sessions, cp.instructions
       FROM consultation_procedures cp JOIN procedures p ON p.id = cp.procedure_id
      WHERE cp.consultation_id = ? AND cp.kind = ? ORDER BY cp.line_no LIMIT 100`,
    [consultationId, kind],
  );
  return rows.map((r) => ({ procedureId: Number(r.procedure_id), code: r.code, name: r.name, schedule: r.schedule, sessions: num(r.sessions), instructions: r.instructions ?? null }));
}

// Procedure requests of completed consultations that are still to be billed: no bill line yet, or the bill they were billed on is cancelled.
// `sinceDate` bounds the list by visit date. Bounded (rule 16).
export async function listPendingProcedureRequests(campusId, sinceDate, conn = db) {
  const [rows] = await conn.execute(
    `SELECT cp.id, cp.kind, cp.procedure_id, p.code, p.name, cp.schedule, cp.sessions, cp.instructions,
            c.patient_id, pt.uhid, pt.full_name AS patient_name, v.id AS visit_id, v.visit_date, v.visit_no, d.full_name AS doctor_name
       FROM consultation_procedures cp
       JOIN consultations c ON c.id = cp.consultation_id AND c.status = 'COMPLETED' AND c.campus_id = ?
       JOIN op_visits v ON v.id = c.visit_id
       JOIN patients pt ON pt.id = c.patient_id
       JOIN doctors d ON d.id = c.doctor_id
       JOIN procedures p ON p.id = cp.procedure_id
       LEFT JOIN bill_lines bl ON bl.id = cp.bill_line_id
       LEFT JOIN bills b ON b.id = bl.bill_id
      WHERE (cp.bill_line_id IS NULL OR b.status <> 'ACTIVE') AND v.visit_date >= ?
      ORDER BY v.visit_date DESC, cp.id LIMIT 300`,
    [campusId, sinceDate],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    kind: r.kind,
    procedureId: Number(r.procedure_id),
    procedureCode: r.code,
    procedureName: r.name,
    schedule: r.schedule,
    sessions: num(r.sessions),
    instructions: r.instructions ?? null,
    patientId: Number(r.patient_id),
    uhid: r.uhid,
    patientName: r.patient_name,
    visitId: Number(r.visit_id),
    visitDate: isoDate(r.visit_date),
    visitNo: r.visit_no,
    doctorName: r.doctor_name,
  }));
}

// The consultation requests billed on the lines of one bill of this campus: [{ id, procedureId, billLineId }] (to put them back on an edited bill).
export async function listRequestsBilledOnBill(campusId, billId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT cp.id, cp.procedure_id, cp.bill_line_id
       FROM consultation_procedures cp JOIN bill_lines bl ON bl.id = cp.bill_line_id JOIN consultations c ON c.id = cp.consultation_id
      WHERE bl.bill_id = ? AND c.campus_id = ? LIMIT 200`,
    [billId, campusId],
  );
  return rows.map((x) => ({ id: Number(x.id), procedureId: Number(x.procedure_id), billLineId: Number(x.bill_line_id) }));
}

// Marks one request billed on a bill line. Only a request of this patient and campus, for this procedure, that is still pending; false = it is not
// (someone billed it first, or it does not match).
export async function claimProcedureRequest({ campusId, patientId, requestId, procedureId, billLineId }, conn = db) {
  const [result] = await conn.execute(
    `UPDATE consultation_procedures cp
       JOIN consultations c ON c.id = cp.consultation_id
       LEFT JOIN bill_lines bl ON bl.id = cp.bill_line_id
       LEFT JOIN bills b ON b.id = bl.bill_id
        SET cp.bill_line_id = ?
      WHERE cp.id = ? AND cp.procedure_id = ? AND c.patient_id = ? AND c.campus_id = ? AND c.status = 'COMPLETED'
        AND (cp.bill_line_id IS NULL OR b.status <> 'ACTIVE')`,
    [billLineId, requestId, procedureId, patientId, campusId],
  );
  return result.affectedRows === 1;
}

// ---- IP admission request (one per consultation) ----

export async function getAdmission(consultationId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.admission_type, a.priority, a.department_id, d.name AS department_name, a.bed_category, rt.name AS bed_category_name, a.provisional_diagnosis, a.reason,
            a.expected_stay_days, a.insurance_type, a.remarks, a.status
       FROM consultation_admission_requests a LEFT JOIN departments d ON d.id = a.department_id LEFT JOIN room_types rt ON rt.campus_id = a.campus_id AND rt.code = a.bed_category WHERE a.consultation_id = ? LIMIT 1`,
    [consultationId],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    admissionType: r.admission_type,
    priority: r.priority,
    departmentId: r.department_id == null ? null : Number(r.department_id),
    departmentName: r.department_name ?? null,
    bedCategory: r.bed_category, // the code of the room type asked for
    bedCategoryName: r.bed_category_name ?? r.bed_category,
    provisionalDiagnosis: r.provisional_diagnosis ?? null,
    reason: r.reason ?? null,
    expectedStayDays: num(r.expected_stay_days),
    insuranceType: r.insurance_type,
    remarks: r.remarks ?? null,
    status: r.status,
  };
}

// The request is replaced as a whole while the consultation is open (null = none / withdrawn).
export async function replaceAdmission(consultation, admission, userId, conn = db) {
  await conn.execute("DELETE FROM consultation_admission_requests WHERE consultation_id = ?", [consultation.id]);
  if (!admission) return;
  await conn.execute(
    `INSERT INTO consultation_admission_requests (campus_id, consultation_id, patient_id, doctor_id, admission_type, priority, department_id, bed_category,
            provisional_diagnosis, reason, expected_stay_days, insurance_type, remarks, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [consultation.campusId, consultation.id, consultation.patientId, consultation.doctorId, admission.admissionType, admission.priority, admission.departmentId, admission.bedCategory, admission.provisionalDiagnosis, admission.reason, admission.expectedStayDays, admission.insuranceType, admission.remarks, userId],
  );
}

// Admission requests of COMPLETED consultations that the IP admission desk has not handled yet (status REQUESTED), oldest first. Bounded.
export async function listPendingAdmissionRequests(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, a.admission_type, a.priority, a.department_id, dp.name AS department_name, a.bed_category, rt.name AS bed_category_name, a.provisional_diagnosis, a.reason,
            a.expected_stay_days, a.insurance_type, a.remarks, a.created_at,
            c.patient_id, c.visit_id, pt.uhid, pt.full_name AS patient_name, pt.mobile_no, v.visit_no, v.visit_date, d.full_name AS doctor_name
       FROM consultation_admission_requests a
       JOIN consultations c ON c.id = a.consultation_id AND c.status = 'COMPLETED'
       JOIN patients pt ON pt.id = c.patient_id
       JOIN op_visits v ON v.id = c.visit_id
       JOIN doctors d ON d.id = a.doctor_id
       LEFT JOIN departments dp ON dp.id = a.department_id
       LEFT JOIN room_types rt ON rt.campus_id = a.campus_id AND rt.code = a.bed_category
      WHERE a.campus_id = ? AND a.status = 'REQUESTED'
      ORDER BY (a.priority = 'URGENT') DESC, a.created_at LIMIT 200`,
    [campusId],
  );
  return rows.map(mapAdmissionRequest);
}

export async function getAdmissionRequestById(id, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, a.campus_id, a.status, a.doctor_id, a.admission_type, a.priority, a.department_id, dp.name AS department_name, a.bed_category, rt.name AS bed_category_name,
            a.provisional_diagnosis, a.reason, a.expected_stay_days, a.insurance_type, a.remarks, a.created_at,
            c.patient_id, c.visit_id, c.status AS consultation_status, pt.uhid, pt.full_name AS patient_name, pt.mobile_no, v.visit_no, v.visit_date, d.full_name AS doctor_name
       FROM consultation_admission_requests a
       JOIN consultations c ON c.id = a.consultation_id
       JOIN patients pt ON pt.id = c.patient_id
       JOIN op_visits v ON v.id = c.visit_id
       JOIN doctors d ON d.id = a.doctor_id
       LEFT JOIN departments dp ON dp.id = a.department_id
       LEFT JOIN room_types rt ON rt.campus_id = a.campus_id AND rt.code = a.bed_category
      WHERE a.id = ? LIMIT 1 ${conn === db ? "" : "FOR UPDATE"}`,
    [id],
  );
  return rows[0] ? { ...mapAdmissionRequest(rows[0]), campusId: Number(rows[0].campus_id), status: rows[0].status, consultationStatus: rows[0].consultation_status, doctorId: Number(rows[0].doctor_id) } : null;
}

// Moves a request out of REQUESTED (to ADMITTED or DECLINED). False = it was no longer REQUESTED (someone handled it first).
export async function closeAdmissionRequest(id, { status, userId, declineReason = null }, conn = db) {
  const [result] = await conn.execute(
    "UPDATE consultation_admission_requests SET status = ?, handled_at = UTC_TIMESTAMP(3), handled_by = ?, decline_reason = ? WHERE id = ? AND status = 'REQUESTED'",
    [status, userId, declineReason, id],
  );
  return result.affectedRows === 1;
}

const mapAdmissionRequest = (r) => ({
  id: Number(r.id),
  admissionType: r.admission_type,
  priority: r.priority,
  departmentId: r.department_id == null ? null : Number(r.department_id),
  departmentName: r.department_name ?? null,
  bedCategory: r.bed_category,
  bedCategoryName: r.bed_category_name ?? r.bed_category,
  provisionalDiagnosis: r.provisional_diagnosis ?? null,
  reason: r.reason ?? null,
  expectedStayDays: num(r.expected_stay_days),
  insuranceType: r.insurance_type,
  remarks: r.remarks ?? null,
  requestedAt: isoTime(r.created_at),
  patientId: Number(r.patient_id),
  visitId: Number(r.visit_id),
  uhid: r.uhid,
  patientName: r.patient_name,
  mobileNo: r.mobile_no ?? null,
  visitNo: r.visit_no,
  visitDate: isoDate(r.visit_date),
  doctorName: r.doctor_name,
});

// The active departments of the campus a doctor can name as the admitting department: [{ id, name }].
export async function listAdmittingDepartments(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT d.id, d.name FROM departments d JOIN organizations o ON o.id = d.organization_id
      WHERE o.campus_id = ? AND d.is_active = 1 ORDER BY d.name LIMIT 300`,
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), name: r.name }));
}

// The departments that have an active speciality (the clinical departments), each with the ids of its specialities, so the IP admission
// desk can offer only the doctors of the chosen department (doctor -> speciality -> department).
export async function listSpecialityDepartments(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT d.id, d.name, JSON_ARRAYAGG(JSON_OBJECT('id', s.id, 'name', s.name)) AS specialities
       FROM departments d
       JOIN organizations o ON o.id = d.organization_id
       JOIN specialities s ON s.department_id = d.id AND s.campus_id = o.campus_id AND s.is_active = 1
      WHERE o.campus_id = ? AND d.is_active = 1
      GROUP BY d.id, d.name ORDER BY d.name LIMIT 300`,
    [campusId],
  );
  return rows.map((r) => {
    const specialities = (typeof r.specialities === "string" ? JSON.parse(r.specialities) : r.specialities).map((s) => ({ id: Number(s.id), name: s.name })).sort((a, b) => a.name.localeCompare(b.name));
    return { id: Number(r.id), name: r.name, specialities, specialityIds: specialities.map((s) => s.id) };
  });
}

// A doctor's favourite procedures (the heart): the ids, in the order they were marked.
export async function listFavoriteProcedureIds(doctorId, conn = db) {
  const [rows] = await conn.execute("SELECT procedure_id FROM doctor_favorite_procedures WHERE doctor_id = ? ORDER BY id LIMIT 200", [doctorId]);
  return rows.map((r) => Number(r.procedure_id));
}

export async function addFavoriteProcedure(campusId, doctorId, procedureId, conn = db) {
  const [result] = await conn.execute("INSERT IGNORE INTO doctor_favorite_procedures (campus_id, doctor_id, procedure_id) VALUES (?, ?, ?)", [campusId, doctorId, procedureId]);
  return result.affectedRows === 1;
}

export async function removeFavoriteProcedure(doctorId, procedureId, conn = db) {
  const [result] = await conn.execute("DELETE FROM doctor_favorite_procedures WHERE doctor_id = ? AND procedure_id = ?", [doctorId, procedureId]);
  return result.affectedRows === 1;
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

// What became of each prescription line (in line order): how many units the pharmacy dispensed on sales that still stand.
export async function listDispensedByLine(consultationId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT COALESCE(SUM(CASE WHEN s.status = 'ACTIVE' THEN l.quantity ELSE 0 END), 0) AS dispensed
       FROM consultation_prescriptions p
       LEFT JOIN pharmacy_sale_lines l ON l.prescription_id = p.id
       LEFT JOIN pharmacy_sales s ON s.id = l.sale_id
      WHERE p.consultation_id = ? GROUP BY p.id, p.line_no ORDER BY p.line_no LIMIT 100`,
    [consultationId],
  );
  return rows.map((r) => Number(r.dispensed));
}

// What became of each procedure request (in line order): the bill number when it stands, null while pending (or when its bill was cancelled).
export async function listBillNoByProcedureLine(consultationId, kind = "PROCEDURE", conn = db) {
  const [rows] = await conn.execute(
    `SELECT b.bill_no, b.status
       FROM consultation_procedures cp
       LEFT JOIN bill_lines bl ON bl.id = cp.bill_line_id
       LEFT JOIN bills b ON b.id = bl.bill_id
      WHERE cp.consultation_id = ? AND cp.kind = ? ORDER BY cp.line_no LIMIT 100`,
    [consultationId, kind],
  );
  return rows.map((r) => (r.status === "ACTIVE" ? r.bill_no : null));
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
// start, then token or slot. `doctorId` null = every doctor of the campus. Cancelled visits are left out. One page at a time (bounded).
export async function listQueue(campusId, visitDate, doctorId, { limit = 25, offset = 0 } = {}, conn = db) {
  const safeLimit = Math.min(Math.max(Number(limit) || 25, 1), 100);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  const [rows] = await conn.execute(
    `SELECT v.id AS visit_id, v.visit_no, v.visit_type, v.token_no, v.slot_start, v.status AS visit_status, v.visit_date, v.created_at AS visit_created_at,
            s.name AS session_name, p.id AS patient_id, p.uhid, p.full_name, p.gender, p.date_of_birth, p.photo_file_name,
            d.id AS doctor_id, d.full_name AS doctor_name, c.id AS consultation_id, c.status AS consultation_status, ia.status AS assessment_status
       FROM op_visits v
       JOIN patients p ON p.id = v.patient_id
       JOIN doctors d ON d.id = v.doctor_id
       JOIN consultation_sessions s ON s.id = v.session_id
       LEFT JOIN consultations c ON c.visit_id = v.id
       LEFT JOIN initial_assessments ia ON ia.visit_id = v.id
      WHERE v.campus_id = ? AND v.visit_date = ? AND v.status <> 'CANCELLED' ${doctorId ? "AND v.doctor_id = ?" : ""}
      ORDER BY s.start_time, COALESCE(v.token_no, 0), v.slot_start, v.id LIMIT ${safeLimit} OFFSET ${safeOffset}`,
    doctorId ? [campusId, visitDate, doctorId] : [campusId, visitDate],
  );
  return rows.map((r) => ({
    visitId: Number(r.visit_id),
    visitNo: r.visit_no,
    visitType: r.visit_type,
    visitDate: isoDate(r.visit_date),
    visitAt: isoTime(r.visit_created_at),
    tokenNo: r.token_no == null ? null : Number(r.token_no),
    slotStart: r.slot_start == null ? null : String(r.slot_start).slice(0, 5),
    sessionName: r.session_name,
    patientId: Number(r.patient_id),
    uhid: r.uhid,
    patientName: r.full_name,
    gender: r.gender,
    dateOfBirth: isoDate(r.date_of_birth),
    photoFileName: r.photo_file_name ?? null,
    doctorId: Number(r.doctor_id),
    doctorName: r.doctor_name,
    consultationId: r.consultation_id == null ? null : Number(r.consultation_id),
    status: r.consultation_status ?? "WAITING",
    assessmentCompleted: r.assessment_status === "COMPLETED", // the nursing initial assessment of the visit
  }));
}

// How many of the day's visits are in each consultation state (the whole day, not one page).
export async function countQueueByStatus(campusId, visitDate, doctorId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT COALESCE(c.status, 'WAITING') AS status, COUNT(*) AS n
       FROM op_visits v LEFT JOIN consultations c ON c.visit_id = v.id
      WHERE v.campus_id = ? AND v.visit_date = ? AND v.status <> 'CANCELLED' ${doctorId ? "AND v.doctor_id = ?" : ""}
      GROUP BY COALESCE(c.status, 'WAITING')`,
    doctorId ? [campusId, visitDate, doctorId] : [campusId, visitDate],
  );
  const counts = { WAITING: 0, IN_PROGRESS: 0, COMPLETED: 0 };
  for (const r of rows) counts[r.status] = Number(r.n);
  return counts;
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
