import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. An admission is never deleted; cancelling is one update. Lists are bounded (rule 16).
const LIST_LIMIT = 300;

const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const isoTime = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const num = (v) => (v == null ? null : Number(v));

const SELECT = `SELECT a.id, a.campus_id, a.ip_no, a.patient_id, a.request_id, a.visit_id, a.admitted_at, a.admission_type, a.admission_source,
       a.department_id, dp.name AS department_name, a.admitting_doctor_id, ad.full_name AS admitting_doctor_name,
       a.consultant_doctor_id, cd.full_name AS consultant_doctor_name, a.referring_doctor_name, a.provisional_diagnosis, a.admission_reason,
       a.bystander_name, a.bystander_relationship_id, rl.name AS bystander_relationship, a.bystander_mobile, a.bystander_address,
       a.insurance_type, a.expected_discharge_date, a.status, a.cancelled_at, a.cancel_reason, a.created_at,
       pt.uhid, pt.full_name AS patient_name, pt.mobile_no AS patient_mobile, pt.gender, pt.date_of_birth, pt.dob_is_estimated,
       u.display_name AS created_by_name
  FROM ip_admissions a
  JOIN patients pt ON pt.id = a.patient_id
  JOIN departments dp ON dp.id = a.department_id
  JOIN doctors ad ON ad.id = a.admitting_doctor_id
  JOIN doctors cd ON cd.id = a.consultant_doctor_id
  LEFT JOIN relationships rl ON rl.id = a.bystander_relationship_id
  LEFT JOIN users u ON u.id = a.created_by`;

const map = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  ipNo: r.ip_no,
  patientId: Number(r.patient_id),
  requestId: num(r.request_id),
  visitId: num(r.visit_id),
  admittedAt: isoTime(r.admitted_at),
  admissionType: r.admission_type,
  admissionSource: r.admission_source,
  departmentId: Number(r.department_id),
  departmentName: r.department_name,
  admittingDoctorId: Number(r.admitting_doctor_id),
  admittingDoctorName: r.admitting_doctor_name,
  consultantDoctorId: Number(r.consultant_doctor_id),
  consultantDoctorName: r.consultant_doctor_name,
  referringDoctorName: r.referring_doctor_name ?? null,
  provisionalDiagnosis: r.provisional_diagnosis,
  admissionReason: r.admission_reason,
  bystanderName: r.bystander_name,
  bystanderRelationshipId: num(r.bystander_relationship_id),
  bystanderRelationship: r.bystander_relationship ?? null,
  bystanderMobile: r.bystander_mobile,
  bystanderAddress: r.bystander_address ?? null,
  insuranceType: r.insurance_type,
  expectedDischargeDate: isoDate(r.expected_discharge_date),
  status: r.status,
  cancelledAt: isoTime(r.cancelled_at),
  cancelReason: r.cancel_reason ?? null,
  createdAt: isoTime(r.created_at),
  createdByName: r.created_by_name ?? null,
  patient: { uhid: r.uhid, fullName: r.patient_name, mobileNo: r.patient_mobile ?? null, gender: r.gender ?? null, dateOfBirth: isoDate(r.date_of_birth), dobIsEstimated: Boolean(Number(r.dob_is_estimated)) },
});

export async function insertAdmission(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO ip_admissions (campus_id, ip_no, patient_id, request_id, visit_id, admitted_at, admission_type, admission_source, department_id, admitting_doctor_id,
            consultant_doctor_id, referring_doctor_name, provisional_diagnosis, admission_reason, bystander_name, bystander_relationship_id, bystander_mobile,
            bystander_address, insurance_type, expected_discharge_date, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.ipNo, d.patientId, d.requestId, d.visitId, d.admittedAt, d.admissionType, d.admissionSource, d.departmentId, d.admittingDoctorId, d.consultantDoctorId, d.referringDoctorName, d.provisionalDiagnosis, d.admissionReason, d.bystanderName, d.bystanderRelationshipId, d.bystanderMobile, d.bystanderAddress, d.insuranceType, d.expectedDischargeDate, d.createdBy],
  );
  return Number(result.insertId);
}

export async function getAdmission(id, conn = db) {
  const [rows] = await conn.execute(`${SELECT} WHERE a.id = ? LIMIT 1`, [id]);
  return rows[0] ? map(rows[0]) : null;
}

// The admission locked for the rest of the transaction (an update, a document tick and a cancellation queue up here).
export async function lockAdmission(id, conn = db) {
  const [rows] = await conn.execute(`${SELECT} WHERE a.id = ? LIMIT 1 FOR UPDATE OF a`, [id]);
  return rows[0] ? map(rows[0]) : null;
}

// Admissions of the campus, newest first; `status` filters, `q` matches the IP number, the UHID or the patient's name. Bounded.
export async function listAdmissions(campusId, { status = null, q = null } = {}, conn = db) {
  const params = [campusId];
  let where = "WHERE a.campus_id = ?";
  if (status) {
    where += " AND a.status = ?";
    params.push(status);
  }
  if (q) {
    where += " AND (a.ip_no LIKE ? OR pt.uhid LIKE ? OR pt.full_name LIKE ?)";
    const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    params.push(like, like, like);
  }
  const [rows] = await conn.execute(`${SELECT} ${where} ORDER BY a.admitted_at DESC, a.id DESC LIMIT ${LIST_LIMIT}`, params);
  return rows.map(map);
}

// Does the patient have an admission that stands (ADMITTED)? Returns it (the IP number) or null.
export async function findStandingAdmission(patientId, conn = db) {
  const [rows] = await conn.execute("SELECT id, ip_no FROM ip_admissions WHERE patient_id = ? AND status = 'ADMITTED' LIMIT 1", [patientId]);
  return rows[0] ? { id: Number(rows[0].id), ipNo: rows[0].ip_no } : null;
}

export async function updateAdmission(id, d, conn = db) {
  await conn.execute(
    `UPDATE ip_admissions SET consultant_doctor_id = ?, referring_doctor_name = ?, provisional_diagnosis = ?, admission_reason = ?, bystander_name = ?,
            bystander_relationship_id = ?, bystander_mobile = ?, bystander_address = ?, insurance_type = ?, expected_discharge_date = ?, updated_by = ? WHERE id = ?`,
    [d.consultantDoctorId, d.referringDoctorName, d.provisionalDiagnosis, d.admissionReason, d.bystanderName, d.bystanderRelationshipId, d.bystanderMobile, d.bystanderAddress, d.insuranceType, d.expectedDischargeDate, d.updatedBy, id],
  );
}

// Cancels an admission that stands. False = it was not standing any more.
export async function markCancelled(id, { userId, reason }, conn = db) {
  const [result] = await conn.execute(
    "UPDATE ip_admissions SET status = 'CANCELLED', cancelled_at = UTC_TIMESTAMP(3), cancelled_by = ?, cancel_reason = ?, updated_by = ? WHERE id = ? AND status = 'ADMITTED'",
    [userId, reason, userId, id],
  );
  return result.affectedRows === 1;
}

// Sets an admission that stands to DISCHARGED. False = it was not standing any more.
// `at` is the discharge date and time typed at the entry (a Date); without it, now.
export async function markDischarged(id, { userId, type, at = null }, conn = db) {
  const [result] = await conn.execute(
    "UPDATE ip_admissions SET status = 'DISCHARGED', discharged_at = COALESCE(?, UTC_TIMESTAMP(3)), discharged_by = ?, discharge_type = ?, updated_by = ? WHERE id = ? AND status = 'ADMITTED'",
    [at, userId, type, userId, id],
  );
  return result.affectedRows === 1;
}

// A discharge entry made by mistake is reversed: the admission stands again.
export async function reopenDischarged(id, { userId }, conn = db) {
  const [result] = await conn.execute(
    "UPDATE ip_admissions SET status = 'ADMITTED', discharged_at = NULL, discharged_by = NULL, discharge_type = NULL, updated_by = ? WHERE id = ? AND status = 'DISCHARGED'",
    [userId, id],
  );
  return result.affectedRows === 1;
}

export async function insertDocumentRows(admissionId, kinds, conn = db) {
  for (const kind of kinds) await conn.execute("INSERT INTO ip_admission_documents (admission_id, kind) VALUES (?, ?)", [admissionId, kind]);
}

export async function listDocuments(admissionId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT dc.kind, dc.received_at, dc.remarks, u.display_name AS received_by_name
       FROM ip_admission_documents dc LEFT JOIN users u ON u.id = dc.received_by WHERE dc.admission_id = ? ORDER BY dc.id LIMIT 20`,
    [admissionId],
  );
  return rows.map((r) => ({ kind: r.kind, receivedAt: isoTime(r.received_at), remarks: r.remarks ?? null, receivedByName: r.received_by_name ?? null }));
}

// Ticks or unticks one document of the admission.
export async function setDocument(admissionId, { kind, received, remarks, userId }, conn = db) {
  const [result] = await conn.execute(
    `UPDATE ip_admission_documents SET received_at = ${received ? "UTC_TIMESTAMP(3)" : "NULL"}, received_by = ?, remarks = ? WHERE admission_id = ? AND kind = ?`,
    [received ? userId : null, remarks, admissionId, kind],
  );
  return result.affectedRows === 1;
}

// Counts for the IP home: admissions standing and admitted today.
export async function counts(campusId, todayStartUtc, conn = db) {
  const [[row]] = await conn.execute(
    `SELECT SUM(status = 'ADMITTED') AS standing, SUM(status = 'ADMITTED' AND admitted_at >= ?) AS today FROM ip_admissions WHERE campus_id = ?`,
    [todayStartUtc, campusId],
  );
  return { standing: Number(row.standing ?? 0), today: Number(row.today ?? 0) };
}
