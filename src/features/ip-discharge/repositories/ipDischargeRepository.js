import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. A discharge moves INITIATED -> APPROVED -> COMPLETED (or CANCELLED); each move names the status it expects. Clearances are only added. The
// admissions, investigations, services and medicines are only read here. Lists are bounded (rule 16).
const LIMIT = 300;
const isoTime = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const num = (v) => (v == null ? null : Number(v));

const SELECT = `SELECT d.*, ui.display_name AS initiated_by_name, ua.display_name AS approved_by_name, uc.display_name AS completed_by_name, dr.full_name AS doctor_name
  FROM ip_discharges d
  JOIN users ui ON ui.id = d.initiated_by
  LEFT JOIN users ua ON ua.id = d.approved_by
  LEFT JOIN users uc ON uc.id = d.completed_by
  LEFT JOIN doctors dr ON dr.id = d.doctor_id`;

const SUMMARY_COLUMNS = {
  finalDiagnosis: "final_diagnosis",
  presentingComplaints: "presenting_complaints",
  medicalHistory: "medical_history",
  clinicalFindings: "clinical_findings",
  treatmentProvided: "treatment_provided",
  proceduresPerformed: "procedures_performed",
  hospitalCourse: "hospital_course",
  conditionAtDischarge: "condition_at_discharge",
  dischargeMedications: "discharge_medications",
  followUp: "follow_up",
  dietaryAdvice: "dietary_advice",
  warningSigns: "warning_signs",
};

const map = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  admissionId: Number(r.admission_id),
  type: r.discharge_type,
  typeNote: r.type_note ?? null,
  status: r.status,
  doctorName: r.doctor_name ?? null,
  ...Object.fromEntries(Object.entries(SUMMARY_COLUMNS).map(([key, col]) => [key, r[col] ?? null])),
  initiatedAt: isoTime(r.initiated_at),
  initiatedByName: r.initiated_by_name,
  approvedAt: isoTime(r.approved_at),
  approvedByName: r.approved_by_name ?? null,
  completedAt: isoTime(r.completed_at),
  completedByName: r.completed_by_name ?? null,
  overrideReason: r.override_reason ?? null,
  cancelReason: r.cancel_reason ?? null,
});

// The discharge that is not cancelled (there is at most one), or null.
export async function getLive(admissionId, conn = db, { forUpdate = false } = {}) {
  const [rows] = await conn.execute(`${SELECT} WHERE d.admission_id = ? AND d.status <> 'CANCELLED' LIMIT 1${forUpdate ? " FOR UPDATE OF d" : ""}`, [admissionId]);
  return rows[0] ? map(rows[0]) : null;
}

export async function insert(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO ip_discharges (campus_id, admission_id, discharge_type, type_note, doctor_id, final_diagnosis, presenting_complaints, discharge_medications, initiated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.admissionId, d.type, d.typeNote, d.doctorId, d.finalDiagnosis, d.presentingComplaints, d.dischargeMedications, d.initiatedBy],
  );
  return Number(result.insertId);
}

export async function saveSummary(id, summary, userId, conn = db) {
  const keys = Object.keys(SUMMARY_COLUMNS);
  const sets = keys.map((k) => `${SUMMARY_COLUMNS[k]} = ?`).join(", ");
  const [result] = await conn.execute(`UPDATE ip_discharges SET ${sets}, updated_by = ? WHERE id = ? AND status = 'INITIATED'`, [...keys.map((k) => summary[k] ?? null), userId, id]);
  return result.affectedRows === 1;
}

async function step(sql, params, conn) {
  const [result] = await conn.execute(sql, params);
  return result.affectedRows === 1;
}
export const approve = (id, userId, conn = db) => step("UPDATE ip_discharges SET status = 'APPROVED', approved_at = UTC_TIMESTAMP(3), approved_by = ?, updated_by = ? WHERE id = ? AND status = 'INITIATED'", [userId, userId, id], conn);
export const complete = (id, { userId, overrideReason }, conn = db) => step("UPDATE ip_discharges SET status = 'COMPLETED', completed_at = UTC_TIMESTAMP(3), completed_by = ?, override_reason = ?, updated_by = ? WHERE id = ? AND status = 'APPROVED'", [userId, overrideReason, userId, id], conn);
export const cancel = (id, { userId, reason }, conn = db) => step("UPDATE ip_discharges SET status = 'CANCELLED', cancelled_at = UTC_TIMESTAMP(3), cancelled_by = ?, cancel_reason = ?, updated_by = ? WHERE id = ? AND status IN ('INITIATED', 'APPROVED')", [userId, reason, userId, id], conn);

// ---- clearances ----
export async function listClearances(dischargeId, conn = db) {
  const [rows] = await conn.execute("SELECT c.kind, c.note, c.override_reason, c.cleared_at, u.display_name AS cleared_by_name FROM ip_discharge_clearances c JOIN users u ON u.id = c.cleared_by WHERE c.discharge_id = ? ORDER BY c.cleared_at LIMIT 20", [dischargeId]);
  return rows.map((r) => ({ kind: r.kind, note: r.note ?? null, overrideReason: r.override_reason ?? null, clearedAt: isoTime(r.cleared_at), clearedByName: r.cleared_by_name }));
}

// False = this clearance was already given.
export async function insertClearance(d, conn = db) {
  const [result] = await conn.execute("INSERT IGNORE INTO ip_discharge_clearances (discharge_id, kind, note, override_reason, cleared_by) VALUES (?, ?, ?, ?, ?)", [d.dischargeId, d.kind, d.note, d.overrideReason, d.clearedBy]);
  return result.affectedRows === 1;
}

// ---- what is read from the other parts ----
// Work that is still open and would be left behind: tests not yet done, services ordered and not entered.
export async function openWork(admissionId, conn = db) {
  const [[inv]] = await conn.execute("SELECT COUNT(*) AS n FROM ip_investigation_orders WHERE admission_id = ? AND status IN ('ORDERED', 'COLLECTED')", [admissionId]);
  const [[svc]] = await conn.execute("SELECT COUNT(*) AS n FROM ip_service_orders WHERE admission_id = ? AND status = 'ORDERED'", [admissionId]);
  return { investigations: Number(inv.n), serviceOrders: Number(svc.n) };
}

// The medicines ordered and still active, as the lines of a discharge medication list.
export async function activeMedicineLines(admissionId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT i.name AS item_name, o.dose, o.route, o.frequency, o.duration_days, o.timing, o.instructions
       FROM ip_medicine_orders o JOIN items i ON i.id = o.item_id WHERE o.admission_id = ? AND o.status = 'ACTIVE' ORDER BY o.id LIMIT 50`,
    [admissionId],
  );
  return rows.map((r) => ({ itemName: r.item_name, dose: r.dose, route: r.route, frequency: r.frequency, durationDays: Number(r.duration_days), timing: r.timing, instructions: r.instructions ?? null }));
}

// The investigation results of the stay (resulted or approved), and the services given, for the printed summary.
export async function investigationResults(admissionId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT procedure_name, group_name, status, result_text, result_flag, resulted_at FROM ip_investigation_orders WHERE admission_id = ? AND status IN ('RESULTED', 'APPROVED') ORDER BY resulted_at LIMIT 100",
    [admissionId],
  );
  return rows.map((r) => ({ name: r.procedure_name, group: r.group_name, status: r.status, resultText: r.result_text, flag: r.result_flag, resultedAt: isoTime(r.resulted_at) }));
}

export async function servicesGiven(admissionId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT procedure_name, group_name, SUM(quantity) AS qty, MIN(performed_at) AS first_at FROM ip_service_entries WHERE admission_id = ? AND status = 'ACTIVE' GROUP BY procedure_name, group_name ORDER BY first_at LIMIT 100",
    [admissionId],
  );
  return rows.map((r) => ({ name: r.procedure_name, group: r.group_name, quantity: Number(r.qty) }));
}

// ---- the desk ----
// The admissions that stand with their discharge, if one was started.
export async function listStanding(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, a.ip_no, a.admitted_at, a.expected_discharge_date, pt.full_name, pt.uhid, d.id AS discharge_id, d.status AS discharge_status, d.discharge_type,
            (SELECT COUNT(*) FROM ip_discharge_clearances c WHERE c.discharge_id = d.id) AS cleared
       FROM ip_admissions a JOIN patients pt ON pt.id = a.patient_id
       LEFT JOIN ip_discharges d ON d.admission_id = a.id AND d.status <> 'CANCELLED'
      WHERE a.campus_id = ? AND a.status = 'ADMITTED' ORDER BY (d.id IS NULL), a.admitted_at LIMIT ${LIMIT}`,
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), ipNo: r.ip_no, patientName: r.full_name, uhid: r.uhid, admittedAt: isoTime(r.admitted_at), expectedDischargeDate: r.expected_discharge_date ? (r.expected_discharge_date instanceof Date ? r.expected_discharge_date.toISOString().slice(0, 10) : String(r.expected_discharge_date).slice(0, 10)) : null, dischargeId: num(r.discharge_id), status: r.discharge_status ?? null, type: r.discharge_type ?? null, cleared: Number(r.cleared) }));
}

export async function listRecentlyDischarged(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, a.ip_no, a.discharged_at, a.discharge_type, pt.full_name, pt.uhid FROM ip_admissions a JOIN patients pt ON pt.id = a.patient_id
      WHERE a.campus_id = ? AND a.status = 'DISCHARGED' ORDER BY a.discharged_at DESC LIMIT 30`,
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), ipNo: r.ip_no, patientName: r.full_name, uhid: r.uhid, dischargedAt: isoTime(r.discharged_at), type: r.discharge_type }));
}
