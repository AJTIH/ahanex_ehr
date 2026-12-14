import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. Orders change status (ACTIVE -> STOPPED); doses are recorded once (PENDING -> GIVEN / NOT_GIVEN / HELD / REFUSED, or CANCELLED when the order is stopped);
// an issue only has its returned quantity raised; returns are append-only. Stock moves only through stockService. Lists are bounded (rule 16).
const isoTime = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const num = (v) => (v == null ? null : Number(v));
const toDatetime = (d) => d.toISOString().replace("T", " ").slice(0, 23);

// ---- orders ----
const ORDER_SELECT = `SELECT o.id, o.admission_id, o.item_id, i.code AS item_code, i.name AS item_name, i.unit, o.dose, o.route, o.frequency, o.times_per_day, o.units_per_dose,
       o.duration_days, o.start_date, o.end_date, o.timing, o.instructions, o.estimated_qty, o.status, o.stop_reason, o.ordered_at,
       d.full_name AS doctor_name, u.display_name AS ordered_by_name,
       COALESCE((SELECT SUM(s.quantity - s.returned_qty) FROM ip_medicine_issues s WHERE s.order_id = o.id), 0) AS issued_net
  FROM ip_medicine_orders o JOIN items i ON i.id = o.item_id JOIN users u ON u.id = o.ordered_by LEFT JOIN doctors d ON d.id = o.doctor_id`;

const mapOrder = (r) => ({
  id: Number(r.id),
  admissionId: Number(r.admission_id),
  itemId: Number(r.item_id),
  itemCode: r.item_code,
  itemName: r.item_name,
  unit: r.unit,
  dose: r.dose,
  route: r.route,
  frequency: r.frequency,
  timesPerDay: num(r.times_per_day),
  unitsPerDose: Number(r.units_per_dose),
  durationDays: Number(r.duration_days),
  startDate: isoDate(r.start_date),
  endDate: isoDate(r.end_date),
  timing: r.timing,
  instructions: r.instructions ?? null,
  estimatedQty: num(r.estimated_qty),
  status: r.status,
  stopReason: r.stop_reason ?? null,
  orderedAt: isoTime(r.ordered_at),
  doctorName: r.doctor_name ?? null,
  orderedByName: r.ordered_by_name,
  issuedNet: Number(r.issued_net),
});

export async function insertOrder(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO ip_medicine_orders (campus_id, admission_id, item_id, dose, route, frequency, times_per_day, units_per_dose, duration_days, start_date, end_date, timing, instructions, estimated_qty, doctor_id, ordered_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.admissionId, d.itemId, d.dose, d.route, d.frequency, d.timesPerDay, d.unitsPerDose, d.durationDays, d.startDate, d.endDate, d.timing, d.instructions, d.estimatedQty, d.doctorId, d.orderedBy],
  );
  return Number(result.insertId);
}

export async function listOrders(admissionId, conn = db) {
  const [rows] = await conn.execute(`${ORDER_SELECT} WHERE o.admission_id = ? ORDER BY o.status, o.ordered_at DESC, o.id DESC LIMIT 200`, [admissionId]);
  return rows.map(mapOrder);
}

export async function getOrderForUpdate(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, admission_id, item_id, status, estimated_qty, times_per_day FROM ip_medicine_orders WHERE id = ? LIMIT 1 FOR UPDATE", [id]);
  const r = rows[0];
  return r ? { id: Number(r.id), campusId: Number(r.campus_id), admissionId: Number(r.admission_id), itemId: Number(r.item_id), status: r.status, estimatedQty: num(r.estimated_qty), timesPerDay: num(r.times_per_day) } : null;
}

// Net units already issued for an order (issued - returned).
export async function issuedNet(orderId, conn = db) {
  const [[row]] = await conn.execute("SELECT COALESCE(SUM(quantity - returned_qty), 0) AS n FROM ip_medicine_issues WHERE order_id = ?", [orderId]);
  return Number(row.n);
}

export async function stopOrder(id, { userId, reason }, conn = db) {
  const [result] = await conn.execute("UPDATE ip_medicine_orders SET status = 'STOPPED', stopped_at = UTC_TIMESTAMP(3), stopped_by = ?, stop_reason = ? WHERE id = ? AND status = 'ACTIVE'", [userId, reason, id]);
  return result.affectedRows === 1;
}

// Active orders that still need medicine from the pharmacy (nothing issued yet, or less than the course needs), across the admissions that stand.
export async function listOrdersToIssue(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT * FROM (${ORDER_SELECT.replace("SELECT o.id,", "SELECT a.ip_no, pt.full_name AS patient_name, o.id,").replace("FROM ip_medicine_orders o", "FROM ip_medicine_orders o JOIN ip_admissions a ON a.id = o.admission_id JOIN patients pt ON pt.id = a.patient_id")}
        WHERE o.campus_id = ? AND o.status = 'ACTIVE' AND a.status = 'ADMITTED' AND o.end_date >= ?) t
      WHERE t.estimated_qty IS NULL OR t.issued_net < t.estimated_qty ORDER BY t.ordered_at LIMIT 200`,
    [campusId, new Date().toISOString().slice(0, 10)],
  );
  return rows.map((r) => ({ ...mapOrder(r), ipNo: r.ip_no, patientName: r.patient_name }));
}

// ---- doses ----
const mapDose = (r) => ({
  id: Number(r.id),
  orderId: Number(r.order_id),
  admissionId: Number(r.admission_id),
  scheduledAt: isoTime(r.scheduled_at),
  status: r.status,
  actualAt: isoTime(r.actual_at),
  givenDose: r.given_dose ?? null,
  administeredByName: r.administered_by_name ?? null,
  remarks: r.remarks ?? null,
  asNeeded: Boolean(Number(r.as_needed)),
  itemName: r.item_name,
  dose: r.dose,
  route: r.route_order,
  timing: r.timing,
  instructions: r.instructions ?? null,
});

const DOSE_SELECT = `SELECT x.id, x.order_id, x.admission_id, x.scheduled_at, x.status, x.actual_at, x.given_dose, x.remarks, x.as_needed, u.display_name AS administered_by_name,
       i.name AS item_name, o.dose, o.route AS route_order, o.timing, o.instructions
  FROM ip_medicine_doses x JOIN ip_medicine_orders o ON o.id = x.order_id JOIN items i ON i.id = o.item_id LEFT JOIN users u ON u.id = x.administered_by`;

// Insert-ignore: a dose of the same order at the same time exists already -> false.
export async function insertDose(d, conn = db) {
  const [result] = await conn.execute(
    "INSERT IGNORE INTO ip_medicine_doses (campus_id, admission_id, order_id, scheduled_at, status, actual_at, given_dose, route, administered_by, remarks, as_needed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [d.campusId, d.admissionId, d.orderId, toDatetime(d.scheduledAt), d.status ?? "PENDING", d.actualAt ? toDatetime(d.actualAt) : null, d.givenDose ?? null, d.route ?? null, d.administeredBy ?? null, d.remarks ?? null, d.asNeeded ? 1 : 0],
  );
  return result.affectedRows === 1;
}

// The medication chart of an admission: pending doses first (soonest), then what happened (newest first). Bounded.
export async function listDoses(admissionId, conn = db) {
  const [rows] = await conn.execute(`${DOSE_SELECT} WHERE x.admission_id = ? ORDER BY (x.status = 'PENDING') DESC, IF(x.status = 'PENDING', x.scheduled_at, NULL) ASC, x.scheduled_at DESC LIMIT 400`, [admissionId]);
  return rows.map(mapDose);
}

export async function getDoseForUpdate(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, admission_id, order_id, status FROM ip_medicine_doses WHERE id = ? LIMIT 1 FOR UPDATE", [id]);
  const r = rows[0];
  return r ? { id: Number(r.id), campusId: Number(r.campus_id), admissionId: Number(r.admission_id), orderId: Number(r.order_id), status: r.status } : null;
}

export async function recordDose(id, { status, actualAt, givenDose, route, userId, remarks }, conn = db) {
  const [result] = await conn.execute(
    "UPDATE ip_medicine_doses SET status = ?, actual_at = ?, given_dose = ?, route = ?, administered_by = ?, remarks = ? WHERE id = ? AND status = 'PENDING'",
    [status, toDatetime(actualAt), givenDose, route, userId, remarks, id],
  );
  return result.affectedRows === 1;
}

// A stopped order's doses that were not given are cancelled.
export async function cancelPendingDoses(orderId, conn = db) {
  const [result] = await conn.execute("UPDATE ip_medicine_doses SET status = 'CANCELLED' WHERE order_id = ? AND status = 'PENDING'", [orderId]);
  return result.affectedRows;
}

// Doses due now or overdue (and the next hour), across the admissions that stand, soonest first.
export async function listDueDoses(campusId, until, conn = db) {
  const [rows] = await conn.execute(
    `SELECT x.id, x.order_id, x.admission_id, x.scheduled_at, a.ip_no, pt.full_name AS patient_name, i.name AS item_name, o.dose, o.route, o.timing
       FROM ip_medicine_doses x JOIN ip_medicine_orders o ON o.id = x.order_id JOIN items i ON i.id = o.item_id
       JOIN ip_admissions a ON a.id = x.admission_id JOIN patients pt ON pt.id = a.patient_id
      WHERE x.campus_id = ? AND x.status = 'PENDING' AND a.status = 'ADMITTED' AND x.scheduled_at <= ? ORDER BY x.scheduled_at LIMIT 300`,
    [campusId, toDatetime(until)],
  );
  return rows.map((r) => ({ id: Number(r.id), orderId: Number(r.order_id), admissionId: Number(r.admission_id), scheduledAt: isoTime(r.scheduled_at), ipNo: r.ip_no, patientName: r.patient_name, itemName: r.item_name, dose: r.dose, route: r.route, timing: r.timing }));
}

// ---- issues and returns ----
const mapIssue = (r) => ({
  id: Number(r.id),
  orderId: num(r.order_id),
  kind: r.kind,
  itemId: Number(r.item_id),
  itemCode: r.item_code,
  itemName: r.item_name,
  batchId: Number(r.batch_id),
  batchNo: r.batch_no,
  expiryDate: isoDate(r.expiry_date),
  quantity: Number(r.quantity),
  returnedQty: Number(r.returned_qty),
  rate: String(r.rate),
  remarks: r.remarks ?? null,
  issuedAt: isoTime(r.issued_at),
  issuedByName: r.issued_by_name ?? null,
});

export async function insertIssue(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO ip_medicine_issues (campus_id, department_id, admission_id, order_id, kind, item_id, batch_id, item_code, item_name, batch_no, expiry_date, quantity, rate, remarks, issued_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.departmentId, d.admissionId, d.orderId, d.kind, d.itemId, d.batchId, d.itemCode, d.itemName, d.batchNo, d.expiryDate, d.quantity, d.rate, d.remarks, d.issuedBy],
  );
  return Number(result.insertId);
}

export async function listIssues(admissionId, conn = db) {
  const [rows] = await conn.execute("SELECT s.*, u.display_name AS issued_by_name FROM ip_medicine_issues s JOIN users u ON u.id = s.issued_by WHERE s.admission_id = ? ORDER BY s.issued_at DESC, s.id DESC LIMIT 300", [admissionId]);
  return rows.map(mapIssue);
}

// What went back to the pharmacy for an admission, newest first, with the rate of the issue it came from.
export async function listReturns(admissionId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT r.id, r.quantity, r.reason, r.returned_at, s.item_name, s.batch_no, s.rate, u.display_name AS returned_by_name
       FROM ip_medicine_returns r JOIN ip_medicine_issues s ON s.id = r.issue_id JOIN users u ON u.id = r.returned_by
      WHERE s.admission_id = ? ORDER BY r.returned_at DESC, r.id DESC LIMIT 300`,
    [admissionId],
  );
  return rows.map((r) => ({ id: Number(r.id), itemName: r.item_name, batchNo: r.batch_no, quantity: Number(r.quantity), rate: String(r.rate), reason: r.reason, returnedAt: r.returned_at instanceof Date ? r.returned_at.toISOString() : String(r.returned_at), returnedByName: r.returned_by_name }));
}

export async function getIssueForUpdate(id, conn = db) {
  const [rows] = await conn.execute("SELECT * FROM ip_medicine_issues WHERE id = ? LIMIT 1 FOR UPDATE", [id]);
  const r = rows[0];
  return r ? { ...mapIssue(r), campusId: Number(r.campus_id), departmentId: Number(r.department_id), admissionId: Number(r.admission_id) } : null;
}

export async function insertReturn(d, conn = db) {
  await conn.execute("INSERT INTO ip_medicine_returns (campus_id, issue_id, quantity, reason, returned_by) VALUES (?, ?, ?, ?, ?)", [d.campusId, d.issueId, d.quantity, d.reason, d.returnedBy]);
  await conn.execute("UPDATE ip_medicine_issues SET returned_qty = returned_qty + ? WHERE id = ?", [d.quantity, d.issueId]);
}

// ---- admissions and overview ----
export async function getAdmissionForMedicine(admissionId, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, ip_no, status FROM ip_admissions WHERE id = ? LIMIT 1", [admissionId]);
  const r = rows[0];
  return r ? { id: Number(r.id), campusId: Number(r.campus_id), ipNo: r.ip_no, status: r.status } : null;
}

export async function listStandingWithMedicine(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, a.ip_no, pt.full_name, pt.uhid,
            (SELECT COUNT(*) FROM ip_medicine_orders o WHERE o.admission_id = a.id AND o.status = 'ACTIVE') AS active_orders,
            (SELECT COALESCE(SUM((s.quantity - s.returned_qty) * s.rate), 0) FROM ip_medicine_issues s WHERE s.admission_id = a.id) AS charged
       FROM ip_admissions a JOIN patients pt ON pt.id = a.patient_id WHERE a.campus_id = ? AND a.status = 'ADMITTED' ORDER BY a.admitted_at DESC LIMIT 300`,
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), ipNo: r.ip_no, patientName: r.full_name, uhid: r.uhid, activeOrders: Number(r.active_orders), charged: String(r.charged) }));
}
