import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. The charges of the room rent, the services and the medicines are READ here (they belong to their own parts, which are the only writers).
// The ledger, the interim bills and the insurance authorizations are written here; a ledger entry is never edited (a cancellation is its only update),
// an interim bill is never changed. Lists are bounded (rule 16).
const isoTime = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const num = (v) => (v == null ? null : Number(v));

export async function getAdmissionForBill(id, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, a.campus_id, a.ip_no, a.status, a.insurance_type, a.admitted_at, pt.full_name, pt.uhid, pt.mobile_no
       FROM ip_admissions a JOIN patients pt ON pt.id = a.patient_id WHERE a.id = ? LIMIT 1`,
    [id],
  );
  const r = rows[0];
  return r ? { id: Number(r.id), campusId: Number(r.campus_id), ipNo: r.ip_no, status: r.status, insuranceType: r.insurance_type, admittedAt: isoTime(r.admitted_at), patientName: r.full_name, uhid: r.uhid, mobileNo: r.mobile_no ?? null } : null;
}

// The account is changed one operation at a time: this locks the admission row until the transaction ends.
export async function lockAdmission(id, conn = db) {
  await conn.execute("SELECT id FROM ip_admissions WHERE id = ? FOR UPDATE", [id]);
}

// The charges of an admission by category, as money text: [{ category, source, gross, discount, net }]. Room rent, pharmacy and one line per service group.
export async function listCategories(admissionId, conn = db) {
  const [[room]] = await conn.execute("SELECT COALESCE(SUM(amount), 0) AS gross, COALESCE(SUM(discount_amount), 0) AS discount, COALESCE(SUM(net_amount), 0) AS net FROM ip_room_charges WHERE admission_id = ? AND status = 'ACTIVE'", [admissionId]);
  const [services] = await conn.execute(
    "SELECT group_name, SUM(amount) AS gross, SUM(discount_amount) AS discount, SUM(net_amount) AS net FROM ip_service_entries WHERE admission_id = ? AND status = 'ACTIVE' GROUP BY group_name ORDER BY group_name",
    [admissionId],
  );
  const [investigations] = await conn.execute(
    "SELECT group_name, SUM(rate) AS net FROM ip_investigation_orders WHERE admission_id = ? AND status IN ('COLLECTED', 'RESULTED', 'APPROVED') GROUP BY group_name ORDER BY group_name",
    [admissionId],
  );
  const [[pharmacy]] = await conn.execute("SELECT COALESCE(SUM((quantity - returned_qty) * rate), 0) AS net FROM ip_medicine_issues WHERE admission_id = ?", [admissionId]);
  // A test is charged from the moment it is collected / done, at its group's name (Laboratory, Radiology ...); a service group of the same name adds to it.
  const byGroup = new Map();
  for (const s of services) byGroup.set(s.group_name, { category: s.group_name, source: "SERVICE", gross: Math.round(Number(s.gross) * 100), discount: Math.round(Number(s.discount) * 100), net: Math.round(Number(s.net) * 100) });
  for (const i of investigations) {
    const row = byGroup.get(i.group_name) ?? { category: i.group_name, source: "SERVICE", gross: 0, discount: 0, net: 0 };
    byGroup.set(i.group_name, { ...row, gross: row.gross + Math.round(Number(i.net) * 100), net: row.net + Math.round(Number(i.net) * 100) });
  }
  const money = (paise) => `${Math.floor(Math.round(paise) / 100)}.${String(Math.round(paise) % 100).padStart(2, "0")}`;
  const out = [];
  if (Number(room.net) > 0 || Number(room.gross) > 0) out.push({ category: "Room rent", source: "ROOM_RENT", gross: String(room.gross), discount: String(room.discount), net: String(room.net) });
  for (const g of [...byGroup.values()].sort((x, y) => x.category.localeCompare(y.category))) out.push({ category: g.category, source: g.source, gross: money(g.gross), discount: money(g.discount), net: money(g.net) });
  if (Number(pharmacy.net) > 0) out.push({ category: "Pharmacy", source: "PHARMACY", gross: String(pharmacy.net), discount: "0.00", net: String(pharmacy.net) });
  return out;
}

const mapEntry = (r) => ({
  id: Number(r.id),
  entryType: r.entry_type,
  amount: String(r.amount),
  mode: r.mode ?? null,
  reference: r.reference ?? null,
  advanceId: num(r.advance_id),
  instrumentType: r.instrument_type ?? null,
  bank: r.bank ?? null,
  instrumentDate: r.instrument_date == null ? null : r.instrument_date instanceof Date ? r.instrument_date.toISOString().slice(0, 10) : String(r.instrument_date).slice(0, 10),
  cardLast4: r.card_last4 ?? null,
  machine: r.machine ?? null,
  documentNo: r.document_no ?? null,
  reason: r.reason ?? null,
  status: r.status,
  cancelReason: r.cancel_reason ?? null,
  createdAt: isoTime(r.created_at),
  createdByName: r.created_by_name ?? null,
});

export async function listEntries(admissionId, conn = db) {
  const [rows] = await conn.execute("SELECT e.*, u.display_name AS created_by_name FROM ip_account_entries e JOIN users u ON u.id = e.created_by WHERE e.admission_id = ? ORDER BY e.created_at, e.id LIMIT 500", [admissionId]);
  return rows.map(mapEntry);
}

export async function insertEntry(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO ip_account_entries (campus_id, admission_id, advance_id, entry_type, amount, mode, reference, instrument_type, bank, instrument_date, card_last4, machine, document_no, reason, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.admissionId, d.advanceId ?? null, d.entryType, d.amount, d.mode, d.reference, d.instrumentType ?? null, d.bank ?? null, d.instrumentDate ?? null, d.cardLast4 ?? null, d.machine ?? null, d.documentNo, d.reason, d.createdBy],
  );
  return Number(result.insertId);
}

// The entries of one advance that still stand, locked for the rest of the transaction.
export async function listAdvanceEntriesForUpdate(advanceId, conn = db) {
  const [rows] = await conn.execute("SELECT e.*, NULL AS created_by_name FROM ip_account_entries e WHERE e.advance_id = ? AND e.status = 'ACTIVE' ORDER BY e.id LIMIT 10 FOR UPDATE", [advanceId]);
  return rows.map(mapEntry);
}

export async function getEntryForUpdate(id, conn = db) {
  const [rows] = await conn.execute("SELECT e.*, NULL AS created_by_name FROM ip_account_entries e WHERE e.id = ? LIMIT 1 FOR UPDATE", [id]);
  return rows[0] ? { ...mapEntry(rows[0]), campusId: Number(rows[0].campus_id), admissionId: Number(rows[0].admission_id) } : null;
}

export async function getEntry(id, conn = db) {
  const [rows] = await conn.execute("SELECT e.*, u.display_name AS created_by_name FROM ip_account_entries e JOIN users u ON u.id = e.created_by WHERE e.id = ? LIMIT 1", [id]);
  return rows[0] ? { ...mapEntry(rows[0]), campusId: Number(rows[0].campus_id), admissionId: Number(rows[0].admission_id) } : null;
}

export async function cancelEntry(id, { userId, reason }, conn = db) {
  const [result] = await conn.execute("UPDATE ip_account_entries SET status = 'CANCELLED', cancelled_at = UTC_TIMESTAMP(3), cancelled_by = ?, cancel_reason = ? WHERE id = ? AND status = 'ACTIVE'", [userId, reason, id]);
  return result.affectedRows === 1;
}

// ---- interim bills ----
const mapBill = (r) => ({
  id: Number(r.id),
  admissionId: Number(r.admission_id),
  billNo: r.bill_no,
  billType: r.bill_type,
  gross: String(r.gross_amount),
  lineDiscount: String(r.line_discount),
  accountDiscount: String(r.account_discount),
  netPayable: String(r.net_payable),
  received: String(r.received),
  depositHeld: String(r.deposit_held),
  balance: String(r.balance),
  generatedAt: isoTime(r.generated_at),
  generatedByName: r.generated_by_name ?? null,
});

export async function insertBill(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO ip_interim_bills (campus_id, admission_id, bill_no, bill_type, request_id, gross_amount, line_discount, account_discount, net_payable, received, deposit_held, balance, generated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.admissionId, d.billNo, d.billType ?? "INTERIM", d.requestId ?? null, d.gross, d.lineDiscount, d.accountDiscount, d.netPayable, d.received, d.depositHeld, d.balance, d.generatedBy],
  );
  return Number(result.insertId);
}

export async function insertBillLine(d, conn = db) {
  await conn.execute("INSERT INTO ip_interim_bill_lines (bill_id, line_no, category, description, amount, gross_amount, discount_amount) VALUES (?, ?, ?, ?, ?, ?, ?)", [d.billId, d.lineNo, d.category, d.description, d.amount, d.grossAmount ?? null, d.discountAmount ?? null]);
}

export async function listBills(admissionId, conn = db) {
  const [rows] = await conn.execute("SELECT b.*, u.display_name AS generated_by_name FROM ip_interim_bills b JOIN users u ON u.id = b.generated_by WHERE b.admission_id = ? ORDER BY b.generated_at DESC, b.id DESC LIMIT 100", [admissionId]);
  return rows.map(mapBill);
}

export async function getBill(id, conn = db) {
  const [rows] = await conn.execute("SELECT b.*, u.display_name AS generated_by_name FROM ip_interim_bills b JOIN users u ON u.id = b.generated_by WHERE b.id = ? LIMIT 1", [id]);
  if (!rows[0]) return null;
  const [lines] = await conn.execute("SELECT category, description, amount, gross_amount, discount_amount FROM ip_interim_bill_lines WHERE bill_id = ? ORDER BY line_no LIMIT 200", [id]);
  return { ...mapBill(rows[0]), campusId: Number(rows[0].campus_id), lines: lines.map((l) => ({ category: l.category, description: l.description, amount: String(l.amount), gross: l.gross_amount == null ? null : String(l.gross_amount), discount: l.discount_amount == null ? null : String(l.discount_amount) })) };
}

// ---- insurance authorizations ----
const mapAuth = (r) => ({ id: Number(r.id), insurer: r.insurer, policyNo: r.policy_no, authNo: r.auth_no ?? null, approvedAmount: r.approved_amount == null ? null : String(r.approved_amount), status: r.status, remarks: r.remarks ?? null, updatedAt: isoTime(r.updated_at) });

export async function listAuths(admissionId, conn = db) {
  const [rows] = await conn.execute("SELECT * FROM ip_insurance_auths WHERE admission_id = ? ORDER BY id LIMIT 50", [admissionId]);
  return rows.map(mapAuth);
}

export async function insertAuth(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO ip_insurance_auths (campus_id, admission_id, insurer, policy_no, auth_no, approved_amount, status, remarks, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [d.campusId, d.admissionId, d.insurer, d.policyNo, d.authNo, d.approvedAmount, d.status, d.remarks, d.createdBy]);
  return Number(result.insertId);
}

export async function getAuthForUpdate(id, conn = db) {
  const [rows] = await conn.execute("SELECT * FROM ip_insurance_auths WHERE id = ? LIMIT 1 FOR UPDATE", [id]);
  return rows[0] ? { ...mapAuth(rows[0]), campusId: Number(rows[0].campus_id), admissionId: Number(rows[0].admission_id) } : null;
}

export async function updateAuth(id, d, conn = db) {
  await conn.execute("UPDATE ip_insurance_auths SET auth_no = ?, approved_amount = ?, status = ?, remarks = ?, updated_by = ? WHERE id = ?", [d.authNo, d.approvedAmount, d.status, d.remarks, d.updatedBy, id]);
}

// ---- overview ----
// The admissions that stand with the pieces of their account, to work the totals out in code with the same rules as the account page.
export async function listStandingAccounts(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, a.ip_no, a.insurance_type, pt.full_name, pt.uhid,
            (SELECT COALESCE(SUM(net_amount), 0) FROM ip_room_charges WHERE admission_id = a.id AND status = 'ACTIVE')
          + (SELECT COALESCE(SUM(net_amount), 0) FROM ip_service_entries WHERE admission_id = a.id AND status = 'ACTIVE')
          + (SELECT COALESCE(SUM((quantity - returned_qty) * rate), 0) FROM ip_medicine_issues WHERE admission_id = a.id)
          + (SELECT COALESCE(SUM(rate), 0) FROM ip_investigation_orders WHERE admission_id = a.id AND status IN ('COLLECTED', 'RESULTED', 'APPROVED')) AS charges,
            (SELECT COALESCE(SUM(amount), 0) FROM ip_account_entries WHERE admission_id = a.id AND status = 'ACTIVE' AND entry_type IN ('ADVANCE', 'PAYMENT', 'DEPOSIT_ADJUST')) AS money_in,
            (SELECT COALESCE(SUM(amount), 0) FROM ip_account_entries WHERE admission_id = a.id AND status = 'ACTIVE' AND entry_type = 'REFUND_ADVANCE') AS refunded,
            (SELECT COALESCE(SUM(amount), 0) FROM ip_account_entries WHERE admission_id = a.id AND status = 'ACTIVE' AND entry_type = 'DISCOUNT') AS discount,
            (SELECT COALESCE(SUM(CASE entry_type WHEN 'DEPOSIT' THEN amount ELSE -amount END), 0) FROM ip_account_entries WHERE admission_id = a.id AND status = 'ACTIVE' AND entry_type IN ('DEPOSIT', 'REFUND_DEPOSIT', 'DEPOSIT_ADJUST')) AS deposit_held
       FROM ip_admissions a JOIN patients pt ON pt.id = a.patient_id WHERE a.campus_id = ? AND a.status = 'ADMITTED' ORDER BY a.admitted_at DESC LIMIT 300`,
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), ipNo: r.ip_no, insuranceType: r.insurance_type, patientName: r.full_name, uhid: r.uhid, charges: String(r.charges), moneyIn: String(r.money_in), refunded: String(r.refunded), discount: String(r.discount), depositHeld: String(r.deposit_held) }));
}

export { num };
