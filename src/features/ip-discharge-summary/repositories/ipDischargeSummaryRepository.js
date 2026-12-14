import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. One summary per admission: a DRAFT that is written any time (also before the discharge) and APPROVED once the doctor approves it after the
// discharge entry. Lists are bounded (rule 16).
const isoTime = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));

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
  status: r.status,
  doctorName: r.doctor_name ?? null,
  ...Object.fromEntries(Object.entries(SUMMARY_COLUMNS).map(([key, col]) => [key, r[col] ?? null])),
  updatedAt: isoTime(r.updated_at),
  approvedAt: isoTime(r.approved_at),
  approvedByName: r.approved_by_name ?? null,
});

const SELECT = `SELECT s.*, dr.full_name AS doctor_name, ua.display_name AS approved_by_name
  FROM ip_discharge_summaries s LEFT JOIN doctors dr ON dr.id = s.doctor_id LEFT JOIN users ua ON ua.id = s.approved_by`;

export async function getByAdmission(admissionId, conn = db, { forUpdate = false } = {}) {
  const [rows] = await conn.execute(`${SELECT} WHERE s.admission_id = ? LIMIT 1${forUpdate ? " FOR UPDATE OF s" : ""}`, [admissionId]);
  return rows[0] ? map(rows[0]) : null;
}

// Writes the draft (creating it the first time). False = it was approved meanwhile, so nothing changed.
export async function saveDraft(d, conn = db) {
  const keys = Object.keys(SUMMARY_COLUMNS);
  const cols = keys.map((k) => SUMMARY_COLUMNS[k]);
  const [result] = await conn.execute(
    `INSERT INTO ip_discharge_summaries (campus_id, admission_id, doctor_id, ${cols.join(", ")}, created_by, updated_by)
     VALUES (?, ?, ?, ${cols.map(() => "?").join(", ")}, ?, ?)
     ON DUPLICATE KEY UPDATE ${cols.map((c) => `${c} = IF(status = 'DRAFT', VALUES(${c}), ${c})`).join(", ")}, doctor_id = IF(status = 'DRAFT', COALESCE(VALUES(doctor_id), doctor_id), doctor_id),
       updated_by = IF(status = 'DRAFT', VALUES(updated_by), updated_by)`,
    [d.campusId, d.admissionId, d.doctorId ?? null, ...keys.map((k) => d.summary[k] ?? null), d.userId, d.userId],
  );
  return true;
}

export async function approve(admissionId, userId, conn = db) {
  const [result] = await conn.execute("UPDATE ip_discharge_summaries SET status = 'APPROVED', approved_at = UTC_TIMESTAMP(3), approved_by = ?, updated_by = ? WHERE admission_id = ? AND status = 'DRAFT'", [userId, userId, admissionId]);
  return result.affectedRows === 1;
}

// A discharge entry reversed: an approved summary goes back to a draft.
export async function reopen(admissionId, conn = db) {
  await conn.execute("UPDATE ip_discharge_summaries SET status = 'DRAFT', approved_at = NULL, approved_by = NULL WHERE admission_id = ? AND status = 'APPROVED'", [admissionId]);
}

const TAB_WHERE = { notstarted: "s.id IS NULL", draft: "s.status = 'DRAFT'", approved: "s.status = 'APPROVED'" };

// The admitted patients, and the discharged ones whose entry is live, with the summary status and the count of each status.
// `tab`: "all", "notstarted" (nothing written), "draft" (written, waiting for approval) or "approved".
export async function list(campusId, { q = null, tab = "all" } = {}, { limit, offset }, conn = db) {
  const params = [campusId];
  let where = "a.campus_id = ? AND (a.status = 'ADMITTED' OR e.id IS NOT NULL)";
  if (q) {
    where += " AND (a.ip_no LIKE ? OR pt.uhid LIKE ? OR pt.full_name LIKE ?)";
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const tabWhere = TAB_WHERE[tab] ? ` AND ${TAB_WHERE[tab]}` : "";
  const from = `FROM ip_admissions a JOIN patients pt ON pt.id = a.patient_id
       LEFT JOIN ip_discharge_entries e ON e.admission_id = a.id AND e.status = 'ACTIVE'
       LEFT JOIN ip_discharge_summaries s ON s.admission_id = a.id`;
  const [rows] = await conn.execute(
    `SELECT a.id, a.ip_no, a.status AS admission_status, a.admitted_at, pt.full_name, pt.uhid, e.discharged_at, s.status AS summary_status, s.updated_at
       ${from} WHERE ${where}${tabWhere} ORDER BY (a.status = 'ADMITTED'), COALESCE(e.discharged_at, a.admitted_at) DESC, a.id DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    params,
  );
  const [[count]] = await conn.execute(
    `SELECT COUNT(*) AS n_all, COALESCE(SUM(s.id IS NULL), 0) AS n_notstarted, COALESCE(SUM(s.status = 'DRAFT'), 0) AS n_draft, COALESCE(SUM(s.status = 'APPROVED'), 0) AS n_approved ${from} WHERE ${where}`,
    params,
  );
  return {
    rows: rows.map((r) => ({ id: Number(r.id), ipNo: r.ip_no, patientName: r.full_name, uhid: r.uhid, admissionStatus: r.admission_status, admittedAt: isoTime(r.admitted_at), dischargedAt: isoTime(r.discharged_at), summaryStatus: r.summary_status ?? "NONE", updatedAt: isoTime(r.updated_at) })),
    total: Number(count[`n_${tab}`] ?? count.n_all),
    counts: { all: Number(count.n_all), notstarted: Number(count.n_notstarted), draft: Number(count.n_draft), approved: Number(count.n_approved) },
  };
}

export { SUMMARY_COLUMNS };
