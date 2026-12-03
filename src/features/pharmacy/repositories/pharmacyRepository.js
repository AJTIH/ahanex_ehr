import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. Sales, lines, payments and refunds are insert-only; the one update is marking a sale cancelled. The consultation and prescription
// tables are only READ here (the consultation service owns them). Lists are bounded (rule 16).
const LIST_LIMIT = 200;
const isoTime = (v) => (v instanceof Date ? v.toISOString() : String(v));
const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

export async function insertSale(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO pharmacy_sales (campus_id, sale_no, sale_type, patient_id, consultation_id, customer_name, customer_mobile, sale_date, gross_amount,
                                 line_discount_total, bill_discount_amount, bill_discount_reason, total_amount, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.saleNo, d.saleType, d.patientId, d.consultationId, d.customerName, d.customerMobile, d.saleDate, d.grossAmount, d.lineDiscountTotal, d.billDiscountAmount, d.billDiscountReason, d.totalAmount, d.createdBy],
  );
  return Number(result.insertId);
}

export async function insertLine(d, conn = db) {
  await conn.execute(
    `INSERT INTO pharmacy_sale_lines (sale_id, line_no, item_id, batch_id, prescription_id, item_code, item_name, batch_no, expiry_date, quantity, rate, amount,
                                      discount_amount, discount_reason, net_amount)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.saleId, d.lineNo, d.itemId, d.batchId, d.prescriptionId, d.itemCode, d.itemName, d.batchNo, d.expiryDate, d.quantity, d.rate, d.amount, d.discountAmount, d.discountReason, d.netAmount],
  );
}

// The batches and quantities of a sale (to put the stock back when it is cancelled).
export async function listLines(saleId, conn = db) {
  const [rows] = await conn.execute("SELECT batch_id, quantity FROM pharmacy_sale_lines WHERE sale_id = ? ORDER BY batch_id LIMIT 100", [saleId]);
  return rows.map((r) => ({ batchId: Number(r.batch_id), quantity: Number(r.quantity) }));
}

export async function lockSale(id, conn = db) {
  await conn.execute("SELECT id FROM pharmacy_sales WHERE id = ? FOR UPDATE", [id]);
}

export async function getSale(id, conn = db) {
  const [rows] = await conn.execute(
    `SELECT s.id, s.campus_id, s.sale_no, s.total_amount, s.status, s.credit_note_no,
            (SELECT COALESCE(SUM(amount), 0) FROM pharmacy_payments WHERE sale_id = s.id) AS paid_amount,
            (SELECT COALESCE(SUM(amount), 0) FROM pharmacy_refunds WHERE sale_id = s.id) AS refunded_amount
       FROM pharmacy_sales s WHERE s.id = ? LIMIT 1`,
    [id],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    id: Number(r.id),
    campusId: Number(r.campus_id),
    saleNo: r.sale_no,
    totalAmount: String(r.total_amount),
    status: r.status,
    creditNoteNo: r.credit_note_no ?? null,
    paidAmount: String(r.paid_amount),
    refundedAmount: String(r.refunded_amount),
  };
}

export async function insertPayment(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO pharmacy_payments (campus_id, sale_id, receipt_no, amount, mode, reference, received_by) VALUES (?, ?, ?, ?, ?, ?, ?)", [
    d.campusId,
    d.saleId,
    d.receiptNo,
    d.amount,
    d.mode,
    d.reference,
    d.receivedBy,
  ]);
  return Number(result.insertId);
}

export async function insertRefund(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO pharmacy_refunds (campus_id, sale_id, amount, mode, reference, refunded_by) VALUES (?, ?, ?, ?, ?, ?)", [
    d.campusId,
    d.saleId,
    d.amount,
    d.mode,
    d.reference,
    d.refundedBy,
  ]);
  return Number(result.insertId);
}

// Sets CANCELLED only while the sale still stands; false = someone else cancelled it first.
export async function markCancelled(d, conn = db) {
  const [result] = await conn.execute(
    "UPDATE pharmacy_sales SET status = 'CANCELLED', cancelled_at = UTC_TIMESTAMP(3), cancelled_by = ?, cancel_reason = ?, credit_note_no = ? WHERE id = ? AND status = 'ACTIVE'",
    [d.userId, d.reason, d.creditNoteNo, d.id],
  );
  return result.affectedRows === 1;
}

// The sales of one day, newest first, with the party, the money and the status. Bounded.
export async function listSalesOn(campusId, saleDate, conn = db) {
  const [rows] = await conn.execute(
    `SELECT s.id, s.sale_no, s.sale_type, s.patient_id, p.uhid, COALESCE(p.full_name, s.customer_name) AS party_name, s.total_amount, s.status, s.credit_note_no,
            (s.line_discount_total + s.bill_discount_amount) AS discount_total, s.created_at,
            (SELECT COUNT(*) FROM pharmacy_sale_lines l WHERE l.sale_id = s.id) AS line_count,
            (SELECT COALESCE(SUM(amount), 0) FROM pharmacy_payments WHERE sale_id = s.id) AS paid_amount,
            (SELECT COALESCE(SUM(amount), 0) FROM pharmacy_refunds WHERE sale_id = s.id) AS refunded_amount
       FROM pharmacy_sales s LEFT JOIN patients p ON p.id = s.patient_id
      WHERE s.campus_id = ? AND s.sale_date = ?
      ORDER BY s.id DESC LIMIT ${LIST_LIMIT}`,
    [campusId, saleDate],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    saleNo: r.sale_no,
    saleType: r.sale_type,
    patientId: r.patient_id == null ? null : Number(r.patient_id),
    uhid: r.uhid ?? null,
    partyName: r.party_name ?? "Counter customer",
    totalAmount: String(r.total_amount),
    discountAmount: String(r.discount_total),
    status: r.status,
    creditNoteNo: r.credit_note_no ?? null,
    lineCount: Number(r.line_count),
    paidAmount: String(r.paid_amount),
    refundedAmount: String(r.refunded_amount),
    createdAt: isoTime(r.created_at),
  }));
}

// ---- reading the prescriptions (read only) ----

// A consultation as the sale needs to see it: completed, whose patient, which campus.
export async function getConsultationForDispense(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, patient_id, status FROM consultations WHERE id = ? LIMIT 1", [id]);
  const r = rows[0];
  return r ? { id: Number(r.id), campusId: Number(r.campus_id), patientId: Number(r.patient_id), status: r.status } : null;
}

// The prescription lines of a patient's completed consultations since a date, newest first, with how much was already dispensed (sales that
// still stand). Only what dispensing needs: no complaint, diagnosis or notes. Bounded.
export async function listPrescriptionsToDispense(campusId, patientId, since, conn = db) {
  const [rows] = await conn.execute(
    `SELECT c.id AS consultation_id, v.visit_no, v.visit_date, d.full_name AS doctor_name,
            p.id AS prescription_id, p.item_id, p.medicine_name, p.dose, p.frequency, p.duration, p.quantity,
            (SELECT COALESCE(SUM(l.quantity), 0) FROM pharmacy_sale_lines l JOIN pharmacy_sales s ON s.id = l.sale_id
              WHERE l.prescription_id = p.id AND s.status = 'ACTIVE') AS dispensed
       FROM consultations c
       JOIN op_visits v ON v.id = c.visit_id
       JOIN doctors d ON d.id = c.doctor_id
       JOIN consultation_prescriptions p ON p.consultation_id = c.id
      WHERE c.campus_id = ? AND c.patient_id = ? AND c.status = 'COMPLETED' AND v.visit_date >= ?
      ORDER BY v.visit_date DESC, c.id DESC, p.line_no LIMIT 300`,
    [campusId, patientId, since],
  );
  return rows.map((r) => ({
    consultationId: Number(r.consultation_id),
    visitNo: r.visit_no,
    visitDate: isoDate(r.visit_date),
    doctorName: r.doctor_name,
    prescriptionId: Number(r.prescription_id),
    itemId: r.item_id == null ? null : Number(r.item_id),
    medicineName: r.medicine_name,
    dose: r.dose ?? null,
    frequency: r.frequency ?? null,
    duration: r.duration ?? null,
    quantity: r.quantity == null ? null : Number(r.quantity),
    dispensed: Number(r.dispensed),
  }));
}

// Prescription lines of completed consultations since a date that still have something to dispense (nothing dispensed yet when the quantity is not
// set, otherwise dispensed less than prescribed), across patients, newest first. Only what the counter needs. Bounded (rule 16).
export async function listPendingPrescriptions(campusId, since, conn = db) {
  const [rows] = await conn.execute(
    `SELECT c.id AS consultation_id, c.patient_id, c.visit_id, pt.uhid, pt.full_name AS patient_name, v.visit_no, v.visit_date, d.full_name AS doctor_name,
            p.id AS prescription_id, p.item_id, p.medicine_name, p.quantity AS qty,
            (SELECT COALESCE(SUM(l.quantity), 0) FROM pharmacy_sale_lines l JOIN pharmacy_sales s ON s.id = l.sale_id
              WHERE l.prescription_id = p.id AND s.status = 'ACTIVE') AS dispensed
       FROM consultations c
       JOIN op_visits v ON v.id = c.visit_id
       JOIN patients pt ON pt.id = c.patient_id
       JOIN doctors d ON d.id = c.doctor_id
       JOIN consultation_prescriptions p ON p.consultation_id = c.id
      WHERE c.campus_id = ? AND c.status = 'COMPLETED' AND v.visit_date >= ?
     HAVING (qty IS NULL AND dispensed = 0) OR qty > dispensed
      ORDER BY v.visit_date DESC, c.id DESC, p.line_no LIMIT 400`,
    [campusId, since],
  );
  return rows.map((r) => ({
    consultationId: Number(r.consultation_id),
    patientId: Number(r.patient_id),
    visitId: Number(r.visit_id),
    uhid: r.uhid,
    patientName: r.patient_name,
    visitNo: r.visit_no,
    visitDate: isoDate(r.visit_date),
    doctorName: r.doctor_name,
    prescriptionId: Number(r.prescription_id),
    itemId: r.item_id == null ? null : Number(r.item_id),
    medicineName: r.medicine_name,
    quantity: r.qty == null ? null : Number(r.qty),
    dispensed: Number(r.dispensed),
  }));
}

// The prescription lines a sale dispenses, locked (two sales of one prescription queue up here), with how much was dispensed so far.
export async function lockPrescriptionsForDispense(ids, conn = db) {
  if (ids.length === 0) return [];
  const marks = ids.map(() => "?").join(",");
  const [rows] = await conn.execute(
    `SELECT p.id, p.consultation_id, c.patient_id, c.campus_id, c.status AS consultation_status, p.item_id, p.quantity,
            (SELECT COALESCE(SUM(l.quantity), 0) FROM pharmacy_sale_lines l JOIN pharmacy_sales s ON s.id = l.sale_id
              WHERE l.prescription_id = p.id AND s.status = 'ACTIVE') AS dispensed
       FROM consultation_prescriptions p JOIN consultations c ON c.id = p.consultation_id
      WHERE p.id IN (${marks}) ORDER BY p.id FOR UPDATE OF p`,
    ids,
  );
  return rows.map((r) => ({
    id: Number(r.id),
    consultationId: Number(r.consultation_id),
    patientId: Number(r.patient_id),
    campusId: Number(r.campus_id),
    consultationStatus: r.consultation_status,
    itemId: r.item_id == null ? null : Number(r.item_id),
    quantity: r.quantity == null ? null : Number(r.quantity),
    dispensed: Number(r.dispensed),
  }));
}

// One sale with everything a printed copy shows: who it is for, the lines (with batch and expiry), the payments and the refunds. Read only.
export async function getSaleDetail(id, conn = db) {
  const [heads] = await conn.execute(
    `SELECT s.id, s.campus_id, s.sale_no, s.sale_type, s.sale_date, s.patient_id, p.uhid, p.full_name, p.mobile_no, s.customer_name, s.customer_mobile, s.gross_amount,
            s.line_discount_total, s.bill_discount_amount, s.bill_discount_reason, s.total_amount, s.status, s.cancelled_at, s.cancel_reason,
            s.credit_note_no, s.created_at, u.display_name AS created_by_name
       FROM pharmacy_sales s LEFT JOIN patients p ON p.id = s.patient_id LEFT JOIN users u ON u.id = s.created_by WHERE s.id = ? LIMIT 1`,
    [id],
  );
  const h = heads[0];
  if (!h) return null;
  const [lines] = await conn.execute(
    `SELECT line_no, item_code, item_name, batch_no, expiry_date, quantity, rate, amount, discount_amount, discount_reason, net_amount
       FROM pharmacy_sale_lines WHERE sale_id = ? ORDER BY line_no LIMIT 100`,
    [id],
  );
  const [payments] = await conn.execute("SELECT receipt_no, amount, mode, reference, received_at FROM pharmacy_payments WHERE sale_id = ? ORDER BY id LIMIT 50", [id]);
  const [refunds] = await conn.execute("SELECT amount, mode, reference, refunded_at FROM pharmacy_refunds WHERE sale_id = ? ORDER BY id LIMIT 50", [id]);
  return {
    id: Number(h.id),
    campusId: Number(h.campus_id),
    saleNo: h.sale_no,
    saleType: h.sale_type,
    saleDate: isoDate(h.sale_date),
    patient: h.patient_id == null ? null : { id: Number(h.patient_id), uhid: h.uhid, name: h.full_name, mobile: h.mobile_no },
    customerName: h.customer_name ?? null,
    customerMobile: h.customer_mobile ?? null,
    grossAmount: String(h.gross_amount),
    lineDiscountTotal: String(h.line_discount_total),
    billDiscountAmount: String(h.bill_discount_amount),
    billDiscountReason: h.bill_discount_reason ?? null,
    totalAmount: String(h.total_amount),
    status: h.status,
    cancelledAt: h.cancelled_at ? isoTime(h.cancelled_at) : null,
    cancelReason: h.cancel_reason ?? null,
    creditNoteNo: h.credit_note_no ?? null,
    createdAt: isoTime(h.created_at),
    createdByName: h.created_by_name ?? null,
    lines: lines.map((l) => ({
      lineNo: Number(l.line_no),
      code: l.item_code,
      name: l.item_name,
      batchNo: l.batch_no,
      expiryDate: isoDate(l.expiry_date),
      quantity: Number(l.quantity),
      rate: String(l.rate),
      amount: String(l.amount),
      discountAmount: String(l.discount_amount),
      discountReason: l.discount_reason ?? null,
      netAmount: String(l.net_amount),
    })),
    payments: payments.map((p) => ({ receiptNo: p.receipt_no, amount: String(p.amount), mode: p.mode, reference: p.reference ?? null, at: isoTime(p.received_at) })),
    refunds: refunds.map((r) => ({ amount: String(r.amount), mode: r.mode, reference: r.reference ?? null, at: isoTime(r.refunded_at) })),
  };
}
