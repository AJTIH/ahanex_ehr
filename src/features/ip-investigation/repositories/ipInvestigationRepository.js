import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. An order moves forward one status at a time (each move names the status it expects, so two people cannot do the same step); nothing is deleted.
// The admissions are only read here. Lists are bounded (rule 16).
const LIST_LIMIT = 300;
const isoTime = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const num = (v) => (v == null ? null : Number(v));

const SELECT = `SELECT o.*, a.ip_no, pt.full_name AS patient_name, pt.uhid, d.full_name AS doctor_name,
       ub.display_name AS ordered_by_name, uc.display_name AS collected_by_name, ur.display_name AS resulted_by_name, ua.display_name AS approved_by_name, uv.display_name AS reviewed_by_name
  FROM ip_investigation_orders o
  JOIN ip_admissions a ON a.id = o.admission_id
  JOIN patients pt ON pt.id = a.patient_id
  JOIN users ub ON ub.id = o.ordered_by
  LEFT JOIN users uc ON uc.id = o.collected_by
  LEFT JOIN users ur ON ur.id = o.resulted_by
  LEFT JOIN users ua ON ua.id = o.approved_by
  LEFT JOIN users uv ON uv.id = o.reviewed_by
  LEFT JOIN doctors d ON d.id = o.doctor_id`;

const map = (r) => ({
  id: Number(r.id),
  admissionId: Number(r.admission_id),
  campusId: Number(r.campus_id),
  ipNo: r.ip_no,
  patientName: r.patient_name,
  uhid: r.uhid,
  procedureId: Number(r.procedure_id),
  procedureCode: r.procedure_code,
  procedureName: r.procedure_name,
  groupName: r.group_name,
  priority: r.priority,
  clinicalNotes: r.clinical_notes ?? null,
  doctorName: r.doctor_name ?? null,
  status: r.status,
  orderedAt: isoTime(r.ordered_at),
  orderedByName: r.ordered_by_name,
  collectedAt: isoTime(r.collected_at),
  collectedByName: r.collected_by_name ?? null,
  sampleNote: r.sample_note ?? null,
  rate: r.rate == null ? null : String(r.rate),
  resultText: r.result_text ?? null,
  resultFlag: r.result_flag ?? null,
  resultedAt: isoTime(r.resulted_at),
  resultedByName: r.resulted_by_name ?? null,
  approvedAt: isoTime(r.approved_at),
  approvedByName: r.approved_by_name ?? null,
  reviewedAt: isoTime(r.reviewed_at),
  reviewedByName: r.reviewed_by_name ?? null,
  reviewNote: r.review_note ?? null,
  cancelReason: r.cancel_reason ?? null,
  resultedBy: num(r.resulted_by),
});

export async function getAdmissionForInvestigation(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, ip_no, status FROM ip_admissions WHERE id = ? LIMIT 1", [id]);
  const r = rows[0];
  return r ? { id: Number(r.id), campusId: Number(r.campus_id), ipNo: r.ip_no, status: r.status } : null;
}

export async function insertOrder(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO ip_investigation_orders (campus_id, admission_id, procedure_id, procedure_code, procedure_name, group_name, priority, clinical_notes, doctor_id, ordered_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.admissionId, d.procedureId, d.procedureCode, d.procedureName, d.groupName, d.priority, d.clinicalNotes, d.doctorId, d.orderedBy],
  );
  return Number(result.insertId);
}

export async function listForAdmission(admissionId, conn = db) {
  const [rows] = await conn.execute(`${SELECT} WHERE o.admission_id = ? ORDER BY o.ordered_at DESC, o.id DESC LIMIT ${LIST_LIMIT}`, [admissionId]);
  return rows.map(map);
}

// The work still open on the admissions that stand: not yet done, no result, not approved, or approved and not yet reviewed.
export async function listOpen(campusId, conn = db) {
  const [rows] = await conn.execute(
    `${SELECT} WHERE o.campus_id = ? AND a.status = 'ADMITTED' AND (o.status IN ('ORDERED', 'COLLECTED', 'RESULTED') OR (o.status = 'APPROVED' AND o.reviewed_at IS NULL))
     ORDER BY FIELD(o.priority, 'STAT', 'URGENT', 'ROUTINE'), o.ordered_at LIMIT ${LIST_LIMIT}`,
    [campusId],
  );
  return rows.map(map);
}

export async function getForUpdate(id, conn = db) {
  const [rows] = await conn.execute(`${SELECT} WHERE o.id = ? LIMIT 1 FOR UPDATE`, [id]);
  return rows[0] ? map(rows[0]) : null;
}

async function step(sql, params, conn) {
  const [result] = await conn.execute(sql, params);
  return result.affectedRows === 1;
}

export const markCollected = (id, { userId, sampleNote, rate }, conn = db) =>
  step("UPDATE ip_investigation_orders SET status = 'COLLECTED', collected_at = UTC_TIMESTAMP(3), collected_by = ?, sample_note = ?, rate = ? WHERE id = ? AND status = 'ORDERED'", [userId, sampleNote, rate, id], conn);

// The result may be entered again while the report is not approved.
export const saveResult = (id, { userId, resultText, flag }, conn = db) =>
  step("UPDATE ip_investigation_orders SET status = 'RESULTED', result_text = ?, result_flag = ?, resulted_at = UTC_TIMESTAMP(3), resulted_by = ? WHERE id = ? AND status IN ('COLLECTED', 'RESULTED')", [resultText, flag, userId, id], conn);

export const markApproved = (id, { userId }, conn = db) => step("UPDATE ip_investigation_orders SET status = 'APPROVED', approved_at = UTC_TIMESTAMP(3), approved_by = ? WHERE id = ? AND status = 'RESULTED'", [userId, id], conn);

export const markReviewed = (id, { userId, note }, conn = db) =>
  step("UPDATE ip_investigation_orders SET reviewed_at = UTC_TIMESTAMP(3), reviewed_by = ?, review_note = ? WHERE id = ? AND status = 'APPROVED' AND reviewed_at IS NULL", [userId, note, id], conn);

export const markCancelled = (id, { userId, reason }, conn = db) =>
  step("UPDATE ip_investigation_orders SET status = 'CANCELLED', cancelled_at = UTC_TIMESTAMP(3), cancelled_by = ?, cancel_reason = ? WHERE id = ? AND status IN ('ORDERED', 'COLLECTED')", [userId, reason, id], conn);

// The admissions that stand with the number of open tests.
export async function listStandingWithCounts(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, a.ip_no, pt.full_name, pt.uhid,
            (SELECT COUNT(*) FROM ip_investigation_orders o WHERE o.admission_id = a.id AND o.status IN ('ORDERED', 'COLLECTED', 'RESULTED')) AS open_count,
            (SELECT COUNT(*) FROM ip_investigation_orders o WHERE o.admission_id = a.id AND o.status = 'APPROVED') AS done_count
       FROM ip_admissions a JOIN patients pt ON pt.id = a.patient_id WHERE a.campus_id = ? AND a.status = 'ADMITTED' ORDER BY a.admitted_at DESC LIMIT ${LIST_LIMIT}`,
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), ipNo: r.ip_no, patientName: r.full_name, uhid: r.uhid, open: Number(r.open_count), done: Number(r.done_count) }));
}
