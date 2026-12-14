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
  procedureId: num(r.procedure_id), // null on a direct consultation fee and on a surgery charge
  surgeryId: num(r.surgery_id),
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
    `INSERT INTO ip_service_entries (campus_id, admission_id, order_id, batch_id, performed_at, procedure_id, procedure_code, procedure_name, group_name, category_name, department_id, doctor_id, surgery_id,
            quantity, rate, amount, discount_amount, discount_reason, net_amount, performed_by, remarks, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.admissionId, d.orderId, d.batchId ?? null, d.performedAt, d.procedureId, d.procedureCode, d.procedureName, d.groupName, d.categoryName, d.departmentId, d.doctorId, d.surgeryId ?? null, d.quantity, d.rate, d.amount, d.discountAmount ?? "0.00", d.discountReason ?? null, d.netAmount ?? d.amount, d.performedBy, d.remarks, d.createdBy],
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
      WHERE admission_id = ? AND status = 'ACTIVE' AND doctor_id = ? AND ${procedureId === null ? "procedure_id IS NULL AND surgery_id IS NULL" : "procedure_id = ?"}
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

// ---- the service desk: the entries by date, the admission search and the patient card ----
const LOCAL_DAY_FROM = "CONVERT_TZ(?, '+05:30', '+00:00')";
const LOCAL_DAY_TO = "CONVERT_TZ(DATE_ADD(?, INTERVAL 1 DAY), '+05:30', '+00:00')";
// A doctor visit is entered and cancelled on Visit entry: an entry holding a direct fee or a procedure of a visit category is not listed here.
const IS_VISIT_LINE = "(v.procedure_id IS NULL OR EXISTS (SELECT 1 FROM procedures vp JOIN ip_visit_categories vc ON vc.procedure_category_id = vp.category_id AND vc.campus_id = b.campus_id AND vc.is_active = 1 WHERE vp.id = v.procedure_id))";
const LIST_FROM = `FROM ip_service_batches b
  JOIN ip_admissions a ON a.id = b.admission_id
  JOIN patients pt ON pt.id = a.patient_id
  JOIN users u ON u.id = b.created_by
 WHERE b.campus_id = ? AND b.entry_at >= ${LOCAL_DAY_FROM} AND b.entry_at < ${LOCAL_DAY_TO}
   AND EXISTS (SELECT 1 FROM ip_service_entries e WHERE e.batch_id = b.id AND e.status = 'ACTIVE')
   AND NOT EXISTS (SELECT 1 FROM ip_service_entries v WHERE v.batch_id = b.id AND ${IS_VISIT_LINE})`;

// One page of the numbered entries that stand, dated (clinic days) between from and to, newest first.
export async function listEntryBatches(campusId, { from, to, limit, offset }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT b.id, b.service_no, b.entry_at, u.display_name AS created_by_name, a.status, a.ip_no, pt.uhid, pt.full_name,
            (SELECT SUM(e.net_amount) FROM ip_service_entries e WHERE e.batch_id = b.id AND e.status = 'ACTIVE') AS total
       ${LIST_FROM} ORDER BY b.entry_at DESC, b.id DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    [campusId, from, to],
  );
  return rows.map((r) => ({ id: Number(r.id), serviceNo: r.service_no, entryAt: isoTime(r.entry_at), createdByName: r.created_by_name, standing: r.status === "ADMITTED", ipNo: r.ip_no, uhid: r.uhid, patientName: r.full_name, total: String(r.total) }));
}

export async function countEntryBatches(campusId, { from, to }, conn = db) {
  const [rows] = await conn.execute(`SELECT COUNT(*) AS n ${LIST_FROM}`, [campusId, from, to]);
  return Number(rows[0].n);
}

const ADDRESS = "CONCAT_WS(', ', NULLIF(ad.line1, ''), NULLIF(ad.line2, ''), NULLIF(ad.city, ''), NULLIF(ad.district, ''), NULLIF(ad.pincode, ''))";
const WARD_JOINS = `LEFT JOIN patient_addresses ad ON ad.patient_id = pt.id AND ad.is_current = 1
  LEFT JOIN bed_allocations al ON al.admission_id = a.id AND al.released_at IS NULL
  LEFT JOIN beds bd ON bd.id = al.bed_id
  LEFT JOIN rooms r ON r.id = bd.room_id`;
const STATION = "(SELECT s.name FROM ip_nursing_station_rooms sr JOIN ip_nursing_stations s ON s.id = sr.station_id WHERE sr.room_id = r.id LIMIT 1)";
const wardText = (r) => [r.station_name, r.room_name, r.bed_no && `bed ${r.bed_no}`].filter(Boolean).join(" / ") || null;

// The admissions that stand, matched on IP no, UHID, name, mobile, address, nursing station, room or bed. Newest first, at most 50.
export async function searchStanding(campusId, text, conn = db) {
  const like = `%${String(text).replace(/[\\%_]/g, "\\$&")}%`;
  const where = text
    ? `AND (a.ip_no LIKE ? OR pt.uhid LIKE ? OR pt.full_name LIKE ? OR pt.mobile_no LIKE ? OR pt.alt_mobile_no LIKE ? OR ${ADDRESS} LIKE ? OR r.name LIKE ? OR bd.bed_no LIKE ? OR ${STATION} LIKE ?)`
    : "";
  const [rows] = await conn.execute(
    `SELECT a.id, a.ip_no, pt.uhid, pt.full_name, pt.mobile_no, ${ADDRESS} AS address, r.name AS room_name, bd.bed_no, ${STATION} AS station_name
       FROM ip_admissions a JOIN patients pt ON pt.id = a.patient_id ${WARD_JOINS}
      WHERE a.campus_id = ? AND a.status = 'ADMITTED' ${where} ORDER BY a.admitted_at DESC LIMIT 50`,
    [campusId, ...(text ? Array(9).fill(like) : [])],
  );
  return rows.map((r) => ({ id: Number(r.id), ipNo: r.ip_no, uhid: r.uhid, patientName: r.full_name, mobileNo: r.mobile_no ?? null, address: r.address || null, ward: wardText(r) }));
}

// The patient and the doctors of an admission, for the card beside the entry lines.
export async function getAdmissionCard(admissionId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.ip_no, a.admitted_at, pt.uhid, pt.full_name, pt.gender, pt.date_of_birth, pt.dob_is_estimated, pt.mobile_no, ${ADDRESS} AS address,
            r.name AS room_name, bd.bed_no, ${STATION} AS station_name, cd.full_name AS consultant_name, am.full_name AS admitting_name, dp.name AS department_name
       FROM ip_admissions a JOIN patients pt ON pt.id = a.patient_id ${WARD_JOINS}
       JOIN doctors cd ON cd.id = a.consultant_doctor_id
       JOIN doctors am ON am.id = a.admitting_doctor_id
       LEFT JOIN departments dp ON dp.id = a.department_id
      WHERE a.id = ? LIMIT 1`,
    [admissionId],
  );
  const r = rows[0];
  if (!r) return null;
  const dob = r.date_of_birth == null ? null : r.date_of_birth instanceof Date ? r.date_of_birth.toISOString().slice(0, 10) : String(r.date_of_birth).slice(0, 10);
  return { ipNo: r.ip_no, uhid: r.uhid, patientName: r.full_name, gender: r.gender ?? null, dateOfBirth: dob, dobIsEstimated: Boolean(Number(r.dob_is_estimated ?? 0)), mobileNo: r.mobile_no ?? null, address: r.address || null, ward: wardText(r), admittedAt: isoTime(r.admitted_at), consultantName: r.consultant_name, admittingName: r.admitting_name, departmentName: r.department_name ?? null };
}



export async function getAdmissionForService(admissionId, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, ip_no, status, admitted_at, consultant_doctor_id FROM ip_admissions WHERE id = ? LIMIT 1", [admissionId]);
  const r = rows[0];
  return r ? { id: Number(r.id), campusId: Number(r.campus_id), ipNo: r.ip_no, status: r.status, admittedAt: isoTime(r.admitted_at), consultantDoctorId: Number(r.consultant_doctor_id) } : null;
}

// The admission that stands for a patient number: an IP number or a UHID, exactly. Admitted, or discharged with the discharge bill still to make (charges can still be changed). null when none.
export async function findStandingByNumber(campusId, number, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, a.ip_no, pt.full_name, pt.uhid FROM ip_admissions a JOIN patients pt ON pt.id = a.patient_id
      WHERE a.campus_id = ? AND (a.ip_no = ? OR pt.uhid = ?)
        AND (a.status = 'ADMITTED' OR (a.status = 'DISCHARGED' AND EXISTS (SELECT 1 FROM ip_discharge_entries e WHERE e.admission_id = a.id AND e.status = 'ACTIVE' AND e.billing_status = 'PENDING')))
      ORDER BY a.admitted_at DESC LIMIT 1`,
    [campusId, number, number],
  );
  const r = rows[0];
  return r ? { id: Number(r.id), ipNo: r.ip_no, patientName: r.full_name, uhid: r.uhid } : null;
}

export async function listDepartments(campusId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT d.id, d.name FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE o.campus_id = ? AND d.is_active = 1 ORDER BY d.name LIMIT 300",
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), name: r.name }));
}
