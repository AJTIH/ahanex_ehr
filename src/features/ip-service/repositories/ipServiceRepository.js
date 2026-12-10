import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. Orders change status (ORDERED -> PERFORMED / CANCELLED, and back to ORDERED if the entry that fulfilled one is cancelled); entries are never
// edited or deleted: a discount and a cancellation are the only updates. The admissions, doctors and departments are only read here. Bounded (rule 16).
const LIST_LIMIT = 300;

const isoTime = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const num = (v) => (v == null ? null : Number(v));

// ---- orders ----
const ORDER_SELECT = `SELECT o.id, o.admission_id, o.procedure_id, o.quantity, o.remarks, o.doctor_id, o.status, o.ordered_at, o.cancel_reason,
       p.code AS procedure_code, p.name AS procedure_name, p.rate AS procedure_rate, g.name AS group_name, d.full_name AS doctor_name, u.display_name AS ordered_by_name,
       a.ip_no, pt.full_name AS patient_name, pt.uhid
  FROM ip_service_orders o
  JOIN procedures p ON p.id = o.procedure_id
  JOIN procedure_groups g ON g.id = p.group_id
  JOIN ip_admissions a ON a.id = o.admission_id
  JOIN patients pt ON pt.id = a.patient_id
  JOIN users u ON u.id = o.ordered_by
  LEFT JOIN doctors d ON d.id = o.doctor_id`;

const mapOrder = (r) => ({
  id: Number(r.id),
  admissionId: Number(r.admission_id),
  ipNo: r.ip_no,
  patientName: r.patient_name,
  uhid: r.uhid,
  procedureId: Number(r.procedure_id),
  procedureCode: r.procedure_code,
  procedureName: r.procedure_name,
  procedureRate: String(r.procedure_rate),
  groupName: r.group_name,
  quantity: Number(r.quantity),
  remarks: r.remarks ?? null,
  doctorId: num(r.doctor_id),
  doctorName: r.doctor_name ?? null,
  status: r.status,
  orderedAt: isoTime(r.ordered_at),
  orderedByName: r.ordered_by_name,
  cancelReason: r.cancel_reason ?? null,
});

export async function insertOrder(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO ip_service_orders (campus_id, admission_id, procedure_id, quantity, remarks, doctor_id, ordered_by) VALUES (?, ?, ?, ?, ?, ?, ?)", [d.campusId, d.admissionId, d.procedureId, d.quantity, d.remarks, d.doctorId, d.orderedBy]);
  return Number(result.insertId);
}

export async function listOrders(admissionId, conn = db) {
  const [rows] = await conn.execute(`${ORDER_SELECT} WHERE o.admission_id = ? ORDER BY o.ordered_at DESC, o.id DESC LIMIT ${LIST_LIMIT}`, [admissionId]);
  return rows.map(mapOrder);
}

// The orders waiting to be performed, across the admissions that stand, oldest first.
export async function listPendingOrders(campusId, conn = db) {
  const [rows] = await conn.execute(`${ORDER_SELECT} WHERE o.campus_id = ? AND o.status = 'ORDERED' AND a.status = 'ADMITTED' ORDER BY o.ordered_at LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows.map(mapOrder);
}

export async function getOrderForUpdate(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, admission_id, procedure_id, quantity, status FROM ip_service_orders WHERE id = ? LIMIT 1 FOR UPDATE", [id]);
  const r = rows[0];
  return r ? { id: Number(r.id), campusId: Number(r.campus_id), admissionId: Number(r.admission_id), procedureId: Number(r.procedure_id), quantity: Number(r.quantity), status: r.status } : null;
}

// Moves an order from one status to another; false = it was not in the status expected.
export async function moveOrder(id, from, to, extra = {}, conn = db) {
  const [result] = await conn.execute(
    `UPDATE ip_service_orders SET status = ?, cancelled_at = ${to === "CANCELLED" ? "UTC_TIMESTAMP(3)" : "NULL"}, cancelled_by = ?, cancel_reason = ? WHERE id = ? AND status = ?`,
    [to, to === "CANCELLED" ? extra.userId : null, to === "CANCELLED" ? extra.reason : null, id, from],
  );
  return result.affectedRows === 1;
}

// ---- entries ----
const mapEntry = (r) => ({
  id: Number(r.id),
  orderId: num(r.order_id),
  batchId: num(r.batch_id),
  performedAt: isoTime(r.performed_at),
  procedureId: num(r.procedure_id), // null on a direct consultation fee
  procedureCode: r.procedure_code,
  procedureName: r.procedure_name,
  groupName: r.group_name,
  categoryName: r.category_name,
  departmentId: num(r.department_id),
  departmentName: r.department_name ?? null,
  doctorId: num(r.doctor_id),
  doctorName: r.doctor_name ?? null,
  quantity: Number(r.quantity),
  rate: String(r.rate),
  amount: String(r.amount),
  discountAmount: String(r.discount_amount),
  discountReason: r.discount_reason ?? null,
  netAmount: String(r.net_amount),
  performedBy: r.performed_by ?? null,
  remarks: r.remarks ?? null,
  status: r.status,
  cancelReason: r.cancel_reason ?? null,
});

export async function insertEntry(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO ip_service_entries (campus_id, admission_id, order_id, batch_id, performed_at, procedure_id, procedure_code, procedure_name, group_name, category_name, department_id, doctor_id,
            quantity, rate, amount, discount_amount, discount_reason, net_amount, performed_by, remarks, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.admissionId, d.orderId, d.batchId ?? null, d.performedAt, d.procedureId, d.procedureCode, d.procedureName, d.groupName, d.categoryName, d.departmentId, d.doctorId, d.quantity, d.rate, d.amount, d.discountAmount ?? "0.00", d.discountReason ?? null, d.netAmount ?? d.amount, d.performedBy, d.remarks, d.createdBy],
  );
  return Number(result.insertId);
}

export async function listEntries(admissionId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT e.*, dp.name AS department_name, dc.full_name AS doctor_name FROM ip_service_entries e
       LEFT JOIN departments dp ON dp.id = e.department_id LEFT JOIN doctors dc ON dc.id = e.doctor_id
      WHERE e.admission_id = ? ORDER BY e.performed_at DESC, e.id DESC LIMIT ${LIST_LIMIT}`,
    [admissionId],
  );
  return rows.map(mapEntry);
}

// ---- numbered service entries (the Service # of the grid) ----
const mapBatch = (r) => ({ id: Number(r.id), campusId: Number(r.campus_id), admissionId: Number(r.admission_id), serviceNo: r.service_no, entryAt: isoTime(r.entry_at), createdAt: isoTime(r.created_at), createdByName: r.created_by_name ?? null });

export async function insertBatch(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO ip_service_batches (campus_id, admission_id, service_no, entry_at, request_id, created_by) VALUES (?, ?, ?, ?, ?, ?)", [d.campusId, d.admissionId, d.serviceNo, d.entryAt, d.requestId, d.createdBy]);
  return Number(result.insertId);
}

// The numbered entries of an admission, newest first (their lines are the entries with that batch_id).
export async function listBatches(admissionId, conn = db) {
  const [rows] = await conn.execute("SELECT b.*, u.display_name AS created_by_name FROM ip_service_batches b JOIN users u ON u.id = b.created_by WHERE b.admission_id = ? ORDER BY b.id DESC LIMIT 100", [admissionId]);
  return rows.map(mapBatch);
}

export async function getBatch(id, conn = db) {
  const [rows] = await conn.execute("SELECT b.*, u.display_name AS created_by_name FROM ip_service_batches b JOIN users u ON u.id = b.created_by WHERE b.id = ? LIMIT 1", [id]);
  return rows[0] ? mapBatch(rows[0]) : null;
}

export async function listEntriesOfBatch(batchId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT e.*, dp.name AS department_name, dc.full_name AS doctor_name FROM ip_service_entries e
       LEFT JOIN departments dp ON dp.id = e.department_id LEFT JOIN doctors dc ON dc.id = e.doctor_id
      WHERE e.batch_id = ? ORDER BY e.performed_at, e.id LIMIT 100`,
    [batchId],
  );
  return rows.map(mapEntry);
}

// The patient and the place of an admission, for the slip (any admission status).
export async function getPatientForSlip(admissionId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.ip_no, pt.uhid, pt.full_name, pt.gender, pt.date_of_birth, pt.dob_is_estimated, cd.full_name AS consultant_name, CONCAT(r.name, ' / bed ', b.bed_no) AS bed_label
       FROM ip_admissions a JOIN patients pt ON pt.id = a.patient_id JOIN doctors cd ON cd.id = a.consultant_doctor_id
       LEFT JOIN bed_allocations al ON al.admission_id = a.id AND al.released_at IS NULL LEFT JOIN beds b ON b.id = al.bed_id LEFT JOIN rooms r ON r.id = b.room_id
      WHERE a.id = ? LIMIT 1`,
    [admissionId],
  );
  const r = rows[0];
  if (!r) return null;
  const dob = r.date_of_birth instanceof Date ? r.date_of_birth.toISOString().slice(0, 10) : String(r.date_of_birth).slice(0, 10);
  return { ipNo: r.ip_no, uhid: r.uhid, patientName: r.full_name, gender: r.gender, dateOfBirth: dob, dobIsEstimated: Boolean(Number(r.dob_is_estimated ?? 0)), consultantName: r.consultant_name, bedLabel: r.bed_label ?? null };
}

export async function getEntryForUpdate(id, conn = db) {
  const [rows] = await conn.execute("SELECT * FROM ip_service_entries WHERE id = ? LIMIT 1 FOR UPDATE", [id]);
  return rows[0] ? { ...mapEntry(rows[0]), campusId: Number(rows[0].campus_id), admissionId: Number(rows[0].admission_id) } : null;
}

export async function cancelEntry(id, { userId, reason }, conn = db) {
  const [result] = await conn.execute("UPDATE ip_service_entries SET status = 'CANCELLED', cancelled_at = UTC_TIMESTAMP(3), cancelled_by = ?, cancel_reason = ? WHERE id = ? AND status = 'ACTIVE'", [userId, reason, id]);
  return result.affectedRows === 1;
}

export async function setDiscount(id, { discountAmount, reason, netAmount }, conn = db) {
  const [result] = await conn.execute("UPDATE ip_service_entries SET discount_amount = ?, discount_reason = ?, net_amount = ? WHERE id = ? AND status = 'ACTIVE'", [discountAmount, reason, netAmount, id]);
  return result.affectedRows === 1;
}

// ---- doctor visits (a visit is a service line: a direct consultation fee has no procedure, any other is of a visit category) ----
// Holds the admission's row until the transaction ends, so two desks cannot both pass the same-day check.
export async function lockAdmission(admissionId, conn) {
  await conn.execute("SELECT id FROM ip_admissions WHERE id = ? FOR UPDATE", [admissionId]);
}

// A visit of this doctor that stands on that clinic day: of the same visit type, or (procedureId null) any direct consultation fee. null when none.
export async function findSameDayVisit({ admissionId, doctorId, procedureId, date }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT id FROM ip_service_entries
      WHERE admission_id = ? AND status = 'ACTIVE' AND doctor_id = ? AND ${procedureId === null ? "procedure_id IS NULL" : "procedure_id = ?"}
        AND performed_at >= CONVERT_TZ(?, '+05:30', '+00:00') AND performed_at < CONVERT_TZ(DATE_ADD(?, INTERVAL 1 DAY), '+05:30', '+00:00')
      LIMIT 1`,
    [admissionId, doctorId, ...(procedureId === null ? [] : [procedureId]), date, date],
  );
  return rows[0] ? Number(rows[0].id) : null;
}

export async function isVisitProcedure(campusId, procedureId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT p.id FROM procedures p JOIN ip_visit_categories v ON v.procedure_category_id = p.category_id AND v.campus_id = ? AND v.is_active = 1 WHERE p.id = ? LIMIT 1",
    [campusId, procedureId],
  );
  return rows.length > 0;
}

export async function getPatientCategory(admissionId, conn = db) {
  const [rows] = await conn.execute("SELECT pt.category_id FROM ip_admissions a JOIN patients pt ON pt.id = a.patient_id WHERE a.id = ? LIMIT 1", [admissionId]);
  return rows[0] ? Number(rows[0].category_id) : null;
}

// ---- settings, admissions, pickers ----
export async function getSettings(campusId, conn = db) {
  const [rows] = await conn.execute("SELECT allow_direct FROM ip_service_settings WHERE campus_id = ? LIMIT 1", [campusId]);
  return rows[0] ? { allowDirect: Boolean(Number(rows[0].allow_direct)) } : null;
}

export async function upsertSettings(campusId, { allowDirect, userId }, conn = db) {
  await conn.execute("INSERT INTO ip_service_settings (campus_id, allow_direct, updated_by) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE allow_direct = VALUES(allow_direct), updated_by = VALUES(updated_by)", [campusId, allowDirect ? 1 : 0, userId]);
}

export async function getAdmissionForService(admissionId, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, ip_no, status, admitted_at, consultant_doctor_id FROM ip_admissions WHERE id = ? LIMIT 1", [admissionId]);
  const r = rows[0];
  return r ? { id: Number(r.id), campusId: Number(r.campus_id), ipNo: r.ip_no, status: r.status, admittedAt: isoTime(r.admitted_at), consultantDoctorId: Number(r.consultant_doctor_id) } : null;
}

// The admission that stands for a patient number: an IP number or a UHID, exactly. A patient has one standing admission at a time. null when none.
export async function findStandingByNumber(campusId, number, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, a.ip_no, pt.full_name, pt.uhid FROM ip_admissions a JOIN patients pt ON pt.id = a.patient_id
      WHERE a.campus_id = ? AND a.status = 'ADMITTED' AND (a.ip_no = ? OR pt.uhid = ?) ORDER BY a.admitted_at DESC LIMIT 1`,
    [campusId, number, number],
  );
  const r = rows[0];
  return r ? { id: Number(r.id), ipNo: r.ip_no, patientName: r.full_name, uhid: r.uhid } : null;
}

// The admissions that stand with what is charged for services so far and what is still ordered.
export async function listStandingWithServices(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, a.ip_no, a.admitted_at, pt.full_name, pt.uhid,
            (SELECT COALESCE(SUM(e.net_amount), 0) FROM ip_service_entries e WHERE e.admission_id = a.id AND e.status = 'ACTIVE') AS charged,
            (SELECT COUNT(*) FROM ip_service_entries e WHERE e.admission_id = a.id AND e.status = 'ACTIVE') AS line_count,
            (SELECT COUNT(*) FROM ip_service_orders o WHERE o.admission_id = a.id AND o.status = 'ORDERED') AS open_orders
       FROM ip_admissions a JOIN patients pt ON pt.id = a.patient_id
      WHERE a.campus_id = ? AND a.status = 'ADMITTED' ORDER BY a.admitted_at DESC LIMIT ${LIST_LIMIT}`,
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), ipNo: r.ip_no, patientName: r.full_name, uhid: r.uhid, admittedAt: isoTime(r.admitted_at), charged: String(r.charged), lines: Number(r.line_count), openOrders: Number(r.open_orders) }));
}

export async function listDepartments(campusId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT d.id, d.name FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE o.campus_id = ? AND d.is_active = 1 ORDER BY d.name LIMIT 300",
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), name: r.name }));
}
