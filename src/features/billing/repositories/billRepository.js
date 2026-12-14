import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. Bills, lines, payments and refunds are insert-only; the one update is marking a bill cancelled. Lists are bounded (rule 16).
const LIST_LIMIT = 200;

const isoTime = (value) => (value instanceof Date ? value.toISOString() : String(value));

export async function insertBill(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO bills (campus_id, bill_no, patient_id, walk_in_name, walk_in_mobile, walk_in_age, walk_in_sex, walk_in_address, bill_date,
                        gross_amount, line_discount_total, bill_discount_amount, bill_discount_reason, total_amount, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.billNo, d.patientId, d.walkInName, d.walkInMobile, d.walkInAge ?? null, d.walkInSex ?? null, d.walkInAddress ?? null, d.billDate, d.grossAmount, d.lineDiscountTotal, d.billDiscountAmount, d.billDiscountReason, d.totalAmount, d.createdBy],
  );
  return result.insertId;
}

export async function insertLine(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO bill_lines (bill_id, line_no, procedure_id, procedure_code, procedure_name, group_name, category_name, quantity, rate, amount,
                             discount_amount, discount_reason, net_amount)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.billId, d.lineNo, d.procedureId, d.procedureCode, d.procedureName, d.groupName, d.categoryName, d.quantity, d.rate, d.amount, d.discountAmount, d.discountReason, d.netAmount],
  );
  return result.insertId;
}

// Payments, cancellation and refunds of one bill queue up on this lock.
export async function lockBill(id, conn = db) {
  await conn.execute("SELECT id FROM bills WHERE id = ? FOR UPDATE", [id]);
}

export async function getBill(id, conn = db) {
  const [rows] = await conn.execute(
    `SELECT b.id, b.campus_id, b.bill_no, b.patient_id, b.total_amount, b.status, b.credit_note_no,
            (SELECT COALESCE(SUM(amount), 0) FROM bill_payments WHERE bill_id = b.id) AS paid_amount,
            (SELECT COALESCE(SUM(amount), 0) FROM bill_refunds WHERE bill_id = b.id) AS refunded_amount
       FROM bills b WHERE b.id = ? LIMIT 1`,
    [id],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    id: Number(r.id),
    campusId: Number(r.campus_id),
    billNo: r.bill_no,
    patientId: r.patient_id == null ? null : Number(r.patient_id),
    totalAmount: String(r.total_amount),
    status: r.status,
    creditNoteNo: r.credit_note_no ?? null,
    paidAmount: String(r.paid_amount),
    refundedAmount: String(r.refunded_amount),
  };
}

export async function insertPayment(d, conn = db) {
  const [result] = await conn.execute(`INSERT INTO bill_payments (campus_id, bill_id, receipt_no, amount, mode, reference, received_by) VALUES (?, ?, ?, ?, ?, ?, ?)`, [
    d.campusId,
    d.billId,
    d.receiptNo,
    d.amount,
    d.mode,
    d.reference,
    d.receivedBy,
  ]);
  return result.insertId;
}

export async function insertRefund(d, conn = db) {
  const [result] = await conn.execute(`INSERT INTO bill_refunds (campus_id, bill_id, amount, mode, reference, refunded_by) VALUES (?, ?, ?, ?, ?, ?)`, [
    d.campusId,
    d.billId,
    d.amount,
    d.mode,
    d.reference,
    d.refundedBy,
  ]);
  return result.insertId;
}

// Sets CANCELLED only while the bill still stands; false means someone else cancelled it first.
export async function markCancelled(d, conn = db) {
  const [result] = await conn.execute(
    `UPDATE bills SET status = 'CANCELLED', cancelled_at = UTC_TIMESTAMP(3), cancelled_by = ?, cancel_reason = ?, credit_note_no = ? WHERE id = ? AND status = 'ACTIVE'`,
    [d.userId, d.reason, d.creditNoteNo, d.id],
  );
  return result.affectedRows === 1;
}

// The bills of one day, newest first, with the patient's UHID and name (or the typed walk-in name), the money and the status.
export async function listBillsOn(campusId, billDate, conn = db) {
  const [rows] = await conn.execute(
    `SELECT b.id, b.bill_no, b.patient_id, p.uhid, COALESCE(p.full_name, b.walk_in_name) AS party_name, b.total_amount, b.status, b.credit_note_no,
            (b.line_discount_total + b.bill_discount_amount) AS discount_total, b.created_at,
            (SELECT COUNT(*) FROM bill_lines l WHERE l.bill_id = b.id) AS line_count,
            (SELECT COALESCE(SUM(amount), 0) FROM bill_payments WHERE bill_id = b.id) AS paid_amount,
            (SELECT COALESCE(SUM(amount), 0) FROM bill_refunds WHERE bill_id = b.id) AS refunded_amount
       FROM bills b LEFT JOIN patients p ON p.id = b.patient_id
      WHERE b.campus_id = ? AND b.bill_date = ?
      ORDER BY b.id DESC LIMIT ${LIST_LIMIT}`,
    [campusId, billDate],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    billNo: r.bill_no,
    patientId: r.patient_id == null ? null : Number(r.patient_id),
    uhid: r.uhid ?? null,
    partyName: r.party_name,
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

// The bills of a date range (bill date, inclusive), filtered and paged, newest first. q matches the bill number, the UHID, the name or the mobile number.
const SEARCH_PAGE = 20;
export async function searchBills({ campusId, from, to, q, status, page }, conn = db) {
  const where = ["b.campus_id = ?", "b.bill_date BETWEEN ? AND ?"];
  const params = [campusId, from, to];
  if (status) {
    where.push("b.status = ?");
    params.push(status);
  }
  if (q) {
    where.push("(b.bill_no LIKE ? OR p.uhid LIKE ? OR p.full_name LIKE ? OR p.mobile_no LIKE ? OR b.walk_in_name LIKE ? OR b.walk_in_mobile LIKE ?)");
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    params.push(like, like, like, like, like, like);
  }
  const from_ = "FROM bills b LEFT JOIN patients p ON p.id = b.patient_id WHERE " + where.join(" AND ");
  const [[{ total }]] = await conn.execute(`SELECT COUNT(*) AS total ${from_}`, params);
  const offset = (Math.max(1, Number(page) || 1) - 1) * SEARCH_PAGE;
  const [rows] = await conn.execute(
    `SELECT b.id, b.bill_no, b.bill_date, b.patient_id, p.uhid, COALESCE(p.full_name, b.walk_in_name) AS party_name, b.total_amount, b.status, b.credit_note_no,
            (b.line_discount_total + b.bill_discount_amount) AS discount_total, b.created_at,
            (SELECT COALESCE(SUM(amount), 0) FROM bill_payments WHERE bill_id = b.id) AS paid_amount,
            (SELECT COALESCE(SUM(amount), 0) FROM bill_refunds WHERE bill_id = b.id) AS refunded_amount
       ${from_} ORDER BY b.id DESC LIMIT ${SEARCH_PAGE} OFFSET ${offset}`,
    params,
  );
  return {
    total: Number(total),
    pageSize: SEARCH_PAGE,
    rows: rows.map((r) => ({
      id: Number(r.id),
      billNo: r.bill_no,
      billDate: isoDay(r.bill_date),
      patientId: r.patient_id == null ? null : Number(r.patient_id),
      uhid: r.uhid ?? null,
      partyName: r.party_name,
      totalAmount: String(r.total_amount),
      discountAmount: String(r.discount_total),
      status: r.status,
      creditNoteNo: r.credit_note_no ?? null,
      paidAmount: String(r.paid_amount),
      refundedAmount: String(r.refunded_amount),
      createdAt: isoTime(r.created_at),
    })),
  };
}

// One bill with everything a printed copy shows: who it is for, the lines, the payments (the receipts) and the refunds. Read only.
export async function getBillDetail(id, conn = db) {
  const [heads] = await conn.execute(
    `SELECT b.id, b.campus_id, b.bill_no, b.bill_date, b.patient_id, p.uhid, p.full_name, p.mobile_no, b.walk_in_name, b.walk_in_mobile, b.walk_in_age, b.walk_in_sex, b.walk_in_address, b.gross_amount,
            b.line_discount_total, b.bill_discount_amount, b.bill_discount_reason, b.total_amount, b.status, b.cancelled_at, b.cancel_reason,
            b.credit_note_no, b.created_at, u.display_name AS created_by_name
       FROM bills b LEFT JOIN patients p ON p.id = b.patient_id LEFT JOIN users u ON u.id = b.created_by WHERE b.id = ? LIMIT 1`,
    [id],
  );
  const h = heads[0];
  if (!h) return null;
  const [lines] = await conn.execute(
    `SELECT id, procedure_id, line_no, procedure_code, procedure_name, group_name, category_name, quantity, rate, amount, discount_amount, discount_reason, net_amount
       FROM bill_lines WHERE bill_id = ? ORDER BY line_no LIMIT 100`,
    [id],
  );
  const [payments] = await conn.execute("SELECT receipt_no, amount, mode, reference, received_at FROM bill_payments WHERE bill_id = ? ORDER BY id LIMIT 50", [id]);
  const [refunds] = await conn.execute("SELECT amount, mode, reference, refunded_at FROM bill_refunds WHERE bill_id = ? ORDER BY id LIMIT 50", [id]);
  return {
    id: Number(h.id),
    campusId: Number(h.campus_id),
    billNo: h.bill_no,
    billDate: isoDay(h.bill_date),
    patient: h.patient_id == null ? null : { id: Number(h.patient_id), uhid: h.uhid, name: h.full_name, mobile: h.mobile_no },
    walkInName: h.walk_in_name ?? null,
    walkInMobile: h.walk_in_mobile ?? null,
    walkInAge: h.walk_in_age ?? null,
    walkInSex: h.walk_in_sex ?? null,
    walkInAddress: h.walk_in_address ?? null,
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
      lineId: Number(l.id),
      procedureId: Number(l.procedure_id),
      lineNo: Number(l.line_no),
      code: l.procedure_code,
      name: l.procedure_name,
      groupName: l.group_name,
      categoryName: l.category_name,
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

const isoDay = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
