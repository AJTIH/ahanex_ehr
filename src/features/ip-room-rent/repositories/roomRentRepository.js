import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. Tariff rows, charges and add-ons are append-only; the only updates are stopping an add-on and cancelling or discounting a charge line.
// The beds and the admissions belong to other parts of the IP module and are only read here. Lists are bounded (rule 16).
const LIST_LIMIT = 500;

const isoTime = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const num = (v) => (v == null ? null : Number(v));

// ---- tariff ----
const mapTariff = (r) => ({ id: Number(r.id), itemCode: r.item_code, bedId: num(r.bed_id), bedLabel: r.bed_label ?? null, payer: r.payer, rate: String(r.rate), effectiveFrom: isoDate(r.effective_from), createdAt: isoTime(r.created_at), createdByName: r.created_by_name ?? null });

export async function listTariffs(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT t.id, t.item_code, t.bed_id, CONCAT(bl.name, ' / ', r.name, ' / bed ', b.bed_no) AS bed_label, t.payer, t.rate, t.effective_from, t.created_at, u.display_name AS created_by_name
       FROM room_tariffs t LEFT JOIN beds b ON b.id = t.bed_id LEFT JOIN rooms r ON r.id = b.room_id LEFT JOIN floors f ON f.id = r.floor_id LEFT JOIN buildings bl ON bl.id = f.building_id
       LEFT JOIN users u ON u.id = t.created_by
      WHERE t.campus_id = ? ORDER BY t.item_code, t.bed_id, t.payer, t.effective_from DESC LIMIT ${LIST_LIMIT}`,
    [campusId],
  );
  return rows.map(mapTariff);
}

export async function insertTariff(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO room_tariffs (campus_id, item_code, bed_id, payer, rate, effective_from, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)", [d.campusId, d.itemCode, d.bedId, d.payer, d.rate, d.effectiveFrom, d.createdBy]);
  return Number(result.insertId);
}

// A bed of the campus with its category (for a bed-wise rate), or null.
export async function getBedOfCampus(campusId, bedId, conn = db) {
  const [rows] = await conn.execute("SELECT id, category FROM beds WHERE id = ? AND campus_id = ? LIMIT 1", [bedId, campusId]);
  return rows[0] ? { id: Number(rows[0].id), category: rows[0].category } : null;
}

export async function listBedChoices(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT b.id, b.category, CONCAT(bl.name, ' / ', r.name, ' / bed ', b.bed_no) AS label
       FROM beds b JOIN rooms r ON r.id = b.room_id JOIN floors f ON f.id = r.floor_id JOIN buildings bl ON bl.id = f.building_id
      WHERE b.campus_id = ? AND b.is_active = 1 ORDER BY bl.name, f.level_number, r.name, b.bed_no LIMIT 1000`,
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), category: r.category, label: r.label }));
}

// ---- settings and basis ----
export async function getSettings(campusId, conn = db) {
  const [rows] = await conn.execute("SELECT policy, TIME_FORMAT(cutoff_time, '%H:%i') AS cutoff_time FROM room_rent_settings WHERE campus_id = ? LIMIT 1", [campusId]);
  return rows[0] ? { policy: rows[0].policy, cutoffTime: rows[0].cutoff_time } : null;
}

export async function upsertSettings(campusId, { policy, cutoffTime, userId }, conn = db) {
  await conn.execute(
    `INSERT INTO room_rent_settings (campus_id, policy, cutoff_time, updated_by) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE policy = VALUES(policy), cutoff_time = VALUES(cutoff_time), updated_by = VALUES(updated_by)`,
    [campusId, policy, `${cutoffTime}:00`, userId],
  );
}

export async function getBasis(admissionId, conn = db) {
  const [rows] = await conn.execute("SELECT policy, TIME_FORMAT(cutoff_time, '%H:%i') AS cutoff_time FROM ip_room_rent_basis WHERE admission_id = ? LIMIT 1", [admissionId]);
  return rows[0] ? { policy: rows[0].policy, cutoffTime: rows[0].cutoff_time } : null;
}

export async function insertBasis(admissionId, { policy, cutoffTime }, conn = db) {
  await conn.execute("INSERT INTO ip_room_rent_basis (admission_id, policy, cutoff_time) VALUES (?, ?, ?)", [admissionId, policy, `${cutoffTime}:00`]);
}

// ---- add-ons ----
export async function listAddons(admissionId, conn = db) {
  const [rows] = await conn.execute("SELECT id, code, from_date, to_date FROM ip_room_addons WHERE admission_id = ? ORDER BY from_date, id LIMIT 100", [admissionId]);
  return rows.map((r) => ({ id: Number(r.id), code: r.code, fromDate: isoDate(r.from_date), toDate: isoDate(r.to_date) }));
}

export async function insertAddon(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO ip_room_addons (campus_id, admission_id, code, from_date, created_by) VALUES (?, ?, ?, ?, ?)", [d.campusId, d.admissionId, d.code, d.fromDate, d.createdBy]);
  return Number(result.insertId);
}

export async function stopAddon(id, admissionId, toDate, conn = db) {
  const [result] = await conn.execute("UPDATE ip_room_addons SET to_date = ? WHERE id = ? AND admission_id = ? AND to_date IS NULL", [toDate, id, admissionId]);
  return result.affectedRows === 1;
}

// ---- charges ----
const mapCharge = (r) => ({
  id: Number(r.id),
  periodKey: r.period_key,
  chargeDate: isoDate(r.charge_date),
  kind: r.kind,
  itemCode: r.item_code,
  bedId: num(r.bed_id),
  description: r.description,
  fraction: Number(r.fraction),
  rate: String(r.rate),
  amount: String(r.amount),
  discountAmount: String(r.discount_amount),
  discountReason: r.discount_reason ?? null,
  netAmount: String(r.net_amount),
  status: r.status,
  cancelledAt: isoTime(r.cancelled_at),
  cancelReason: r.cancel_reason ?? null,
});

export async function listCharges(admissionId, conn = db) {
  const [rows] = await conn.execute("SELECT * FROM ip_room_charges WHERE admission_id = ? ORDER BY charge_date, id LIMIT 1000", [admissionId]);
  return rows.map(mapCharge);
}

export async function listChargeKeys(admissionId, conn = db) {
  const [rows] = await conn.execute("SELECT period_key FROM ip_room_charges WHERE admission_id = ?", [admissionId]);
  return new Set(rows.map((r) => r.period_key));
}

// False = this period is already charged (a second generation at the same moment, or a line that was cancelled).
export async function insertCharge(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT IGNORE INTO ip_room_charges (campus_id, admission_id, period_key, charge_date, kind, item_code, bed_id, description, fraction, rate, amount, net_amount, tariff_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.admissionId, d.periodKey, d.chargeDate, d.kind, d.itemCode, d.bedId, d.description, d.fraction, d.rate, d.amount, d.amount, d.tariffId, d.createdBy],
  );
  return result.affectedRows === 1;
}

export async function getChargeForUpdate(id, conn = db) {
  const [rows] = await conn.execute("SELECT * FROM ip_room_charges WHERE id = ? LIMIT 1 FOR UPDATE", [id]);
  return rows[0] ? { ...mapCharge(rows[0]), campusId: Number(rows[0].campus_id), admissionId: Number(rows[0].admission_id) } : null;
}

export async function cancelCharge(id, { userId, reason }, conn = db) {
  const [result] = await conn.execute("UPDATE ip_room_charges SET status = 'CANCELLED', cancelled_at = UTC_TIMESTAMP(3), cancelled_by = ?, cancel_reason = ? WHERE id = ? AND status = 'ACTIVE'", [userId, reason, id]);
  return result.affectedRows === 1;
}

export async function setDiscount(id, { discountAmount, reason, netAmount }, conn = db) {
  const [result] = await conn.execute("UPDATE ip_room_charges SET discount_amount = ?, discount_reason = ?, net_amount = ? WHERE id = ? AND status = 'ACTIVE'", [discountAmount, reason, netAmount, id]);
  return result.affectedRows === 1;
}

// ---- admissions (read only) ----
// The admissions that stand, with what room rent they carry so far: [{ id, ipNo, patientName, uhid, admittedAt, insuranceType, charged, lastDate }].
export async function listStandingWithRent(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, a.ip_no, a.admitted_at, a.insurance_type, pt.full_name, pt.uhid,
            COALESCE(SUM(CASE WHEN c.status = 'ACTIVE' THEN c.net_amount END), 0) AS charged, MAX(c.charge_date) AS last_date, COUNT(c.id) AS line_count
       FROM ip_admissions a JOIN patients pt ON pt.id = a.patient_id LEFT JOIN ip_room_charges c ON c.admission_id = a.id
      WHERE a.campus_id = ? AND a.status = 'ADMITTED' GROUP BY a.id ORDER BY a.admitted_at DESC LIMIT 300`,
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), ipNo: r.ip_no, patientName: r.full_name, uhid: r.uhid, admittedAt: isoTime(r.admitted_at), insuranceType: r.insurance_type, charged: String(r.charged), lastDate: isoDate(r.last_date), lines: Number(r.line_count) }));
}

export async function getAdmissionForRent(admissionId, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, ip_no, status, admitted_at, insurance_type FROM ip_admissions WHERE id = ? LIMIT 1", [admissionId]);
  const r = rows[0];
  return r ? { id: Number(r.id), campusId: Number(r.campus_id), ipNo: r.ip_no, status: r.status, admittedAt: isoTime(r.admitted_at), insuranceType: r.insurance_type } : null;
}
