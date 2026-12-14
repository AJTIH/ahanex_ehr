import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. The entry of an admission, the steps that follow it, and the pending requests that stand against an admitted patient. The services of the other
// parts own the requests; here they are only read. Lists are bounded (rule 16).
const isoTime = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const num = (v) => (v == null ? null : Number(v));
const money = (v) => (v == null ? "0.00" : String(v));

const mapEntry = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  admissionId: Number(r.admission_id),
  type: r.discharge_type,
  typeNote: r.type_note ?? null,
  dischargedAt: isoTime(r.discharged_at),
  status: r.status,
  summaryStatus: r.summary_status,
  billingStatus: r.billing_status,
  receiptStatus: r.receipt_status,
  creditStatus: r.credit_status,
  payType: r.pay_type ?? null,
  creditCustomerId: num(r.credit_customer_id),
  creditCustomerName: r.credit_customer_name ?? null,
  creditAmount: money(r.credit_amount),
  enteredAt: isoTime(r.entered_at),
  enteredByName: r.entered_by_name ?? null,
  billedAt: isoTime(r.billed_at),
  receiptAt: isoTime(r.receipt_at),
  creditClearedAt: isoTime(r.credit_cleared_at),
});

const SELECT = "SELECT e.*, u.display_name AS entered_by_name, cc.name AS credit_customer_name FROM ip_discharge_entries e JOIN users u ON u.id = e.entered_by LEFT JOIN ip_credit_customers cc ON cc.id = e.credit_customer_id";

// The live entry (not reversed) of an admission, or null.
export async function getLive(admissionId, conn = db, { forUpdate = false } = {}) {
  const [rows] = await conn.execute(`${SELECT} WHERE e.admission_id = ? AND e.status = 'ACTIVE' LIMIT 1${forUpdate ? " FOR UPDATE OF e" : ""}`, [admissionId]);
  return rows[0] ? mapEntry(rows[0]) : null;
}

export async function insert(d, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO ip_discharge_entries (campus_id, admission_id, discharge_type, type_note, discharged_at, summary_status, entered_by) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [d.campusId, d.admissionId, d.type, d.typeNote, d.dischargedAt, d.summaryStatus ?? "PENDING", d.enteredBy],
  );
  return Number(result.insertId);
}

export async function markReversed(id, { userId, reason }, conn = db) {
  const [result] = await conn.execute(
    "UPDATE ip_discharge_entries SET status = 'REVERSED', reversed_at = UTC_TIMESTAMP(3), reversed_by = ?, reverse_reason = ? WHERE id = ? AND status = 'ACTIVE' AND billing_status = 'PENDING'",
    [userId, reason, id],
  );
  return result.affectedRows === 1;
}

// ---- the steps after the entry ----
export async function setSummaryApproved(admissionId, conn = db) {
  const [result] = await conn.execute("UPDATE ip_discharge_entries SET summary_status = 'APPROVED' WHERE admission_id = ? AND status = 'ACTIVE'", [admissionId]);
  return result.affectedRows === 1;
}

// The discharge bill is made: billing is done. A patient who pays cash has the receipt still to collect unless nothing is owed; a credit patient needs no
// receipt, and what is owed waits on the Pending credit collection screen.
export async function setBilled(id, { userId, credit, balance, creditCustomerId = null }, conn = db) {
  const owes = Number(balance) > 0;
  const receipt = credit ? "NOT_REQUIRED" : owes ? "PENDING" : "DONE";
  const creditStatus = credit && owes ? "PENDING" : "NONE";
  const [result] = await conn.execute(
    `UPDATE ip_discharge_entries
        SET billing_status = 'DONE', billed_at = UTC_TIMESTAMP(3), billed_by = ?, receipt_status = ?, receipt_at = IF(? = 'DONE', UTC_TIMESTAMP(3), NULL),
            credit_status = ?, credit_amount = ?, pay_type = ?, credit_customer_id = ?
      WHERE id = ? AND status = 'ACTIVE' AND billing_status = 'PENDING'`,
    [userId, receipt, receipt, creditStatus, creditStatus === "PENDING" ? balance : "0.00", credit ? "CREDIT" : "CASH", credit ? creditCustomerId : null, id],
  );
  return result.affectedRows === 1;
}

export async function setReceiptDone(id, conn = db) {
  const [result] = await conn.execute("UPDATE ip_discharge_entries SET receipt_status = 'DONE', receipt_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'ACTIVE' AND receipt_status = 'PENDING'", [id]);
  return result.affectedRows === 1;
}

export async function setCreditCollected(id, conn = db) {
  const [result] = await conn.execute("UPDATE ip_discharge_entries SET credit_status = 'COLLECTED', credit_cleared_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'ACTIVE' AND credit_status = 'PENDING'", [id]);
  return result.affectedRows === 1;
}

// ---- pending requests against an admitted patient ----
export async function pendingRequests(admissionId, conn = db) {
  const [services] = await conn.execute(
    "SELECT o.id, p.name AS name, o.quantity, o.ordered_at FROM ip_service_orders o JOIN procedures p ON p.id = o.procedure_id WHERE o.admission_id = ? AND o.status = 'ORDERED' ORDER BY o.id LIMIT 100",
    [admissionId],
  );
  const [tests] = await conn.execute("SELECT id, procedure_name AS name, ordered_at FROM ip_investigation_orders WHERE admission_id = ? AND status = 'ORDERED' ORDER BY id LIMIT 100", [admissionId]);
  const [meds] = await conn.execute(
    "SELECT o.id, i.name AS name, o.dose, o.frequency, o.ordered_at FROM ip_medicine_orders o JOIN items i ON i.id = o.item_id WHERE o.admission_id = ? AND o.status = 'ACTIVE' ORDER BY o.id LIMIT 100",
    [admissionId],
  );
  return [
    ...services.map((r) => ({ kind: "SERVICE", id: Number(r.id), name: r.name, detail: `Quantity ${r.quantity}`, orderedAt: isoTime(r.ordered_at) })),
    ...tests.map((r) => ({ kind: "INVESTIGATION", id: Number(r.id), name: r.name, detail: null, orderedAt: isoTime(r.ordered_at) })),
    ...meds.map((r) => ({ kind: "MEDICINE", id: Number(r.id), name: r.name, detail: [r.dose, r.frequency].filter(Boolean).join(" · "), orderedAt: isoTime(r.ordered_at) })),
  ];
}

// ---- lists ----
// The entries (newest first) whose summary, billing or receipt is still open, or all of them. `step`: "open" | "all".
// `step` also takes "billing_pending" and "billing_done" (the Discharge billing list); `q` matches the name, the IP number or the UHID.
const STEP_WHERE = {
  open: "AND (e.summary_status = 'PENDING' OR e.billing_status = 'PENDING' OR e.receipt_status = 'PENDING')",
  billing_pending: "AND e.billing_status = 'PENDING'",
  billing_done: "AND e.billing_status = 'DONE'",
};
export async function listEntries(campusId, { step = "open", q = null } = {}, { limit, offset }, conn = db) {
  const params = [campusId];
  let open = STEP_WHERE[step] ?? "";
  if (q) {
    open += " AND (a.ip_no LIKE ? OR pt.uhid LIKE ? OR pt.full_name LIKE ?)";
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const [rows] = await conn.execute(
    `SELECT e.*, u.display_name AS entered_by_name, a.ip_no, a.insurance_type, pt.full_name, pt.uhid
       FROM ip_discharge_entries e JOIN users u ON u.id = e.entered_by JOIN ip_admissions a ON a.id = e.admission_id JOIN patients pt ON pt.id = a.patient_id
      WHERE e.campus_id = ? AND e.status = 'ACTIVE' ${open} ORDER BY e.discharged_at DESC, e.id DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    params,
  );
  const [[count]] = await conn.execute(
    `SELECT COUNT(*) AS n FROM ip_discharge_entries e JOIN ip_admissions a ON a.id = e.admission_id JOIN patients pt ON pt.id = a.patient_id WHERE e.campus_id = ? AND e.status = 'ACTIVE' ${open}`,
    params,
  );
  return { rows: rows.map((r) => ({ ...mapEntry(r), ipNo: r.ip_no, insuranceType: r.insurance_type ?? null, patientName: r.full_name, uhid: r.uhid })), total: Number(count.n) };
}

// The discharge bills still to collect: cash bills whose receipt is pending and credit bills (insurance / corporate) not yet paid. kind: all | cash | credit.
export async function listCollectable(campusId, { q = null, kind = "all" } = {}, { limit, offset }, conn = db) {
  const params = [campusId];
  let like = "";
  if (q) {
    like = "AND (a.ip_no LIKE ? OR pt.uhid LIKE ? OR pt.full_name LIKE ?)";
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const cash = "(e.receipt_status = 'PENDING')";
  const credit = "(e.credit_status = 'PENDING')";
  const which = kind === "cash" ? cash : kind === "credit" ? credit : `(${cash} OR ${credit})`;
  const from = `FROM ip_discharge_entries e JOIN users u ON u.id = e.entered_by JOIN ip_admissions a ON a.id = e.admission_id JOIN patients pt ON pt.id = a.patient_id LEFT JOIN ip_credit_customers cc ON cc.id = e.credit_customer_id
      WHERE e.campus_id = ? AND e.status = 'ACTIVE' AND e.billing_status = 'DONE' AND ${which} ${like}`;
  const [rows] = await conn.execute(
    `SELECT e.*, u.display_name AS entered_by_name, cc.name AS credit_customer_name, a.ip_no, a.insurance_type, pt.full_name, pt.uhid ${from} ORDER BY e.billed_at, e.id LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    params,
  );
  const [[count]] = await conn.execute(`SELECT COUNT(*) AS n ${from}`, params);
  return { rows: rows.map((r) => ({ ...mapEntry(r), ipNo: r.ip_no, insuranceType: r.insurance_type ?? null, patientName: r.full_name, uhid: r.uhid })), total: Number(count.n) };
}

export { num };
