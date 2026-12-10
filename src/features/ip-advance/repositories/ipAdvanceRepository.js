import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. An advance header is never edited: a cancellation is its only update. Its money lives in the IP ledger (ip_account_entries, written by the IP billing
// service); the entries are only READ here. Lists are bounded (rule 16).
const isoTime = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

const mapAdvance = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  admissionId: Number(r.admission_id),
  advanceNo: r.advance_no,
  advanceDate: isoDate(r.advance_date),
  description: r.description,
  total: String(r.total),
  status: r.status,
  cancelledAt: isoTime(r.cancelled_at),
  cancelReason: r.cancel_reason ?? null,
  createdAt: isoTime(r.created_at),
  createdByName: r.created_by_name ?? null,
});

const mapLine = (r) => ({
  id: Number(r.id),
  advanceId: Number(r.advance_id),
  mode: r.mode,
  amount: String(r.amount),
  reference: r.reference ?? null,
  instrumentType: r.instrument_type ?? null,
  bank: r.bank ?? null,
  instrumentDate: isoDate(r.instrument_date),
  cardLast4: r.card_last4 ?? null,
  machine: r.machine ?? null,
  status: r.status,
});

const ADVANCE_SELECT = "SELECT a.*, u.display_name AS created_by_name FROM ip_advances a JOIN users u ON u.id = a.created_by";

export async function insertAdvance(d, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO ip_advances (campus_id, admission_id, advance_no, advance_date, description, total, request_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [d.campusId, d.admissionId, d.advanceNo, d.advanceDate, d.description, d.total, d.requestId, d.createdBy],
  );
  return Number(result.insertId);
}

export async function getAdvance(id, conn = db) {
  const [rows] = await conn.execute(`${ADVANCE_SELECT} WHERE a.id = ? LIMIT 1`, [id]);
  return rows[0] ? mapAdvance(rows[0]) : null;
}

export async function lockAdvance(id, conn) {
  const [rows] = await conn.execute(`${ADVANCE_SELECT} WHERE a.id = ? LIMIT 1 FOR UPDATE`, [id]);
  return rows[0] ? mapAdvance(rows[0]) : null;
}

export async function cancelAdvance(id, { userId, reason }, conn = db) {
  const [result] = await conn.execute("UPDATE ip_advances SET status = 'CANCELLED', cancelled_at = UTC_TIMESTAMP(3), cancelled_by = ?, cancel_reason = ? WHERE id = ? AND status = 'ACTIVE'", [userId, reason, id]);
  return result.affectedRows === 1;
}

// The lines (ledger entries) of the given advances: Map(advanceId -> [line]).
async function linesOf(advanceIds, conn) {
  const map = new Map(advanceIds.map((id) => [id, []]));
  if (advanceIds.length === 0) return map;
  const [rows] = await conn.query("SELECT * FROM ip_account_entries WHERE advance_id IN (?) ORDER BY id LIMIT 500", [advanceIds]);
  for (const r of rows) map.get(Number(r.advance_id))?.push(mapLine(r));
  return map;
}

// The advances of an admission, newest first, each with its lines.
export async function listForAdmission(admissionId, conn = db) {
  const [rows] = await conn.execute(`${ADVANCE_SELECT} WHERE a.admission_id = ? ORDER BY a.id DESC LIMIT 100`, [admissionId]);
  const advances = rows.map(mapAdvance);
  const lines = await linesOf(advances.map((a) => a.id), conn);
  return advances.map((a) => ({ ...a, lines: lines.get(a.id) ?? [] }));
}

// One advance with its lines, for the receipt.
export async function getAdvanceWithLines(id, conn = db) {
  const advance = await getAdvance(id, conn);
  if (!advance) return null;
  return { ...advance, lines: (await linesOf([advance.id], conn)).get(advance.id) ?? [] };
}

const PANEL_SELECT = `SELECT a.id, a.ip_no, a.status, a.admitted_at, a.insurance_type, pt.uhid, pt.full_name, pt.gender, pt.date_of_birth, pt.dob_is_estimated, pt.mobile_no,
            TRIM(CONCAT_WS(', ', ad.line1, ad.line2, ad.city, ad.district)) AS address, cd.full_name AS consultant_name,
            CONCAT(r.name, ' / bed ', b.bed_no) AS bed_label
       FROM ip_admissions a
       JOIN patients pt ON pt.id = a.patient_id
       JOIN doctors cd ON cd.id = a.consultant_doctor_id
       LEFT JOIN patient_addresses ad ON ad.patient_id = pt.id AND ad.is_current = 1
       LEFT JOIN bed_allocations al ON al.admission_id = a.id AND al.released_at IS NULL
       LEFT JOIN beds b ON b.id = al.bed_id
       LEFT JOIN rooms r ON r.id = b.room_id`;

const mapPanel = (r) => ({
  admissionId: Number(r.id),
  ipNo: r.ip_no,
  admittedAt: isoTime(r.admitted_at),
  insuranceType: r.insurance_type,
  uhid: r.uhid,
  patientName: r.full_name,
  gender: r.gender,
  dateOfBirth: isoDate(r.date_of_birth),
  dobIsEstimated: Boolean(Number(r.dob_is_estimated ?? 0)),
  mobileNo: r.mobile_no ?? null,
  address: r.address || null,
  consultantName: r.consultant_name,
  bedLabel: r.bed_label ?? null,
});

// The admission that stands for an IP number or a UHID: the patient panel of the screen, or null.
export async function findStandingByNumber(campusId, number, conn = db) {
  const [rows] = await conn.execute(`${PANEL_SELECT} WHERE a.campus_id = ? AND a.status = 'ADMITTED' AND (a.ip_no = ? OR pt.uhid = ?) ORDER BY a.id DESC LIMIT 1`, [campusId, number, number]);
  return rows[0] ? mapPanel(rows[0]) : null;
}

// The same panel for an admission id of the campus that still stands, or null.
export async function findStandingById(campusId, admissionId, conn = db) {
  const [rows] = await conn.execute(`${PANEL_SELECT} WHERE a.campus_id = ? AND a.status = 'ADMITTED' AND a.id = ? LIMIT 1`, [campusId, admissionId]);
  return rows[0] ? mapPanel(rows[0]) : null;
}

// Is there a discharge entry (anything but a cancelled one) for the admission? Locked reading is not needed: the admission row is locked by the caller.
export async function hasLiveDischarge(admissionId, conn = db) {
  const [[row]] = await conn.execute("SELECT COUNT(*) AS n FROM ip_discharges WHERE admission_id = ? AND status <> 'CANCELLED'", [admissionId]);
  return Number(row.n) > 0;
}

// The patient and admission of an advance, for the receipt (any admission status).
export async function getPatientOfAdmission(admissionId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT a.ip_no, pt.uhid, pt.full_name, pt.gender, pt.date_of_birth, pt.dob_is_estimated FROM ip_admissions a JOIN patients pt ON pt.id = a.patient_id WHERE a.id = ? LIMIT 1",
    [admissionId],
  );
  const r = rows[0];
  return r ? { ipNo: r.ip_no, uhid: r.uhid, patientName: r.full_name, gender: r.gender, dateOfBirth: isoDate(r.date_of_birth), dobIsEstimated: Boolean(Number(r.dob_is_estimated ?? 0)) } : null;
}
