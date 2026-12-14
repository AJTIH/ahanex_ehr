import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only: purchase receipts (goods receipts, GRN) and their lines. Insert-only: a receipt is never edited or deleted. Lists are bounded
// (rule 16). Money columns come back as the DECIMAL text ("123.45"); the pool never turns them into floats.
const LINE_LIMIT = 200;

const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const isoTime = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));

const mapReceipt = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  receiptNo: r.receipt_no,
  receiptType: r.receipt_type,
  poId: r.po_id == null ? null : Number(r.po_id),
  poNo: r.po_no ?? null,
  poStatus: r.po_status ?? null,
  supplierId: Number(r.supplier_id),
  supplierCode: r.supplier_code,
  supplierName: r.supplier_name,
  supplierGstin: r.supplier_gstin ?? null,
  supplierStateCode: r.supplier_state_code ?? null,
  departmentId: Number(r.department_id),
  departmentName: r.department_name,
  supplyType: r.supply_type,
  supplierInvoiceNo: r.supplier_invoice_no,
  invoiceDate: isoDate(r.invoice_date),
  receiptDate: isoDate(r.receipt_date),
  discountTotal: String(r.discount_total),
  taxableTotal: String(r.taxable_total),
  cgstTotal: String(r.cgst_total),
  sgstTotal: String(r.sgst_total),
  igstTotal: String(r.igst_total),
  roundOff: String(r.round_off),
  totalAmount: String(r.total_amount),
  notes: r.notes ?? null,
  requestId: r.request_id ?? null,
  lineCount: Number(r.line_count ?? 0),
  createdAt: isoTime(r.created_at),
});

const RECEIPT_SELECT = `SELECT r.id, r.campus_id, r.receipt_no, r.receipt_type, r.po_id, p.po_no, p.status AS po_status, r.supplier_id, s.code AS supplier_code,
            s.name AS supplier_name, s.gstin AS supplier_gstin, s.state_code AS supplier_state_code, r.department_id, d.name AS department_name,
            r.supply_type, r.supplier_invoice_no, r.invoice_date, r.receipt_date, r.discount_total, r.taxable_total, r.cgst_total, r.sgst_total,
            r.igst_total, r.round_off, r.total_amount, r.notes, r.request_id, r.created_at,
            (SELECT COUNT(*) FROM purchase_receipt_lines l WHERE l.receipt_id = r.id) AS line_count
       FROM purchase_receipts r
       JOIN suppliers s ON s.id = r.supplier_id
       JOIN departments d ON d.id = r.department_id
       LEFT JOIN purchase_orders p ON p.id = r.po_id`;

// Every NOT NULL column of purchase_receipts is written (0094 + 0150). receipt_type and po_id go together (chk_purchase_receipts_po_link) and
// total_amount = taxable_total + cgst_total + sgst_total + igst_total + round_off (chk_purchase_receipts_amounts): the service passes exact figures.
export async function insertReceipt(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO purchase_receipts (campus_id, receipt_no, receipt_type, po_id, supplier_id, department_id, supply_type, supplier_invoice_no,
            invoice_date, receipt_date, discount_total, taxable_total, cgst_total, sgst_total, igst_total, round_off, total_amount, notes,
            request_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      d.campusId,
      d.receiptNo,
      d.receiptType,
      d.poId ?? null,
      d.supplierId,
      d.departmentId,
      d.supplyType,
      d.supplierInvoiceNo,
      d.invoiceDate,
      d.receiptDate,
      d.discountTotal,
      d.taxableTotal,
      d.cgstTotal,
      d.sgstTotal,
      d.igstTotal,
      d.roundOff,
      d.totalAmount,
      d.notes ?? null,
      d.requestId ?? null,
      d.createdBy,
    ],
  );
  return result.insertId;
}

// One received batch. line_amount keeps its 0094 meaning (quantity x unit cost, before discount); line_total = taxable + CGST + SGST + IGST
// (chk_purchase_receipt_lines_amounts). free_quantity is stock in on top of quantity, not billed.
export async function insertReceiptLine(d, conn = db) {
  await conn.execute(
    `INSERT INTO purchase_receipt_lines (receipt_id, line_no, po_line_id, item_id, hsn_code, batch_id, quantity, free_quantity, unit_cost,
            discount_percent, mrp, gst_rate, expiry_date, line_amount, taxable_amount, cgst_amount, sgst_amount, igst_amount, line_total)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      d.receiptId,
      d.lineNo,
      d.poLineId ?? null,
      d.itemId,
      d.hsnCode ?? null,
      d.batchId,
      d.quantity,
      d.freeQuantity ?? 0,
      d.unitCost,
      d.discountPercent ?? "0.00",
      d.mrp,
      d.gstRate ?? "0.00",
      d.expiryDate ?? null,
      d.lineAmount,
      d.taxableAmount,
      d.cgstAmount,
      d.sgstAmount,
      d.igstAmount,
      d.lineTotal,
    ],
  );
}

export async function getReceipt(id, conn = db) {
  const [rows] = await conn.execute(`${RECEIPT_SELECT} WHERE r.id = ? LIMIT 1`, [id]);
  return rows[0] ? mapReceipt(rows[0]) : null;
}

// The receipt a request key already made (a double click or a replay), or null.
export async function findReceiptByRequestId(campusId, requestId, conn = db) {
  const [rows] = await conn.execute(`${RECEIPT_SELECT} WHERE r.campus_id = ? AND r.request_id = ? LIMIT 1`, [campusId, requestId]);
  return rows[0] ? mapReceipt(rows[0]) : null;
}

export async function listReceiptLines(receiptId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT l.id, l.line_no, l.po_line_id, l.item_id, i.code AS item_code, i.name AS item_name, i.unit, l.hsn_code, l.batch_id, b.batch_no,
            l.quantity, l.free_quantity, l.unit_cost, l.discount_percent, l.mrp, l.gst_rate, l.expiry_date, l.line_amount, l.taxable_amount,
            l.cgst_amount, l.sgst_amount, l.igst_amount, l.line_total
       FROM purchase_receipt_lines l
       JOIN items i ON i.id = l.item_id
       JOIN stock_batches b ON b.id = l.batch_id
      WHERE l.receipt_id = ? ORDER BY l.line_no LIMIT ${LINE_LIMIT}`,
    [receiptId],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    lineNo: Number(r.line_no),
    poLineId: r.po_line_id == null ? null : Number(r.po_line_id),
    itemId: Number(r.item_id),
    itemCode: r.item_code,
    itemName: r.item_name,
    unit: r.unit,
    hsnCode: r.hsn_code ?? null,
    batchId: Number(r.batch_id),
    batchNo: r.batch_no,
    quantity: Number(r.quantity),
    freeQuantity: Number(r.free_quantity),
    unitCost: String(r.unit_cost),
    discountPercent: String(r.discount_percent),
    mrp: String(r.mrp),
    gstRate: String(r.gst_rate),
    expiryDate: isoDate(r.expiry_date),
    lineAmount: String(r.line_amount),
    taxableAmount: String(r.taxable_amount),
    cgstAmount: String(r.cgst_amount),
    sgstAmount: String(r.sgst_amount),
    igstAmount: String(r.igst_amount),
    lineTotal: String(r.line_total),
  }));
}

// Receipts of a date range (receipt_date), newest first, with the supplier, store, PO number and line count. Filters: receiptType, supplierId,
// departmentId, q (receipt number or supplier invoice number). Bounded: a page.
export async function listReceipts(campusId, { from, to, receiptType, supplierId, departmentId, q, limit, offset }, conn = db) {
  const where = ["r.campus_id = ?", "r.receipt_date BETWEEN ? AND ?"];
  const params = [campusId, from, to];
  if (receiptType) {
    where.push("r.receipt_type = ?");
    params.push(receiptType);
  }
  if (supplierId) {
    where.push("r.supplier_id = ?");
    params.push(supplierId);
  }
  if (departmentId) {
    where.push("r.department_id = ?");
    params.push(departmentId);
  }
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push("(r.receipt_no LIKE ? OR r.supplier_invoice_no LIKE ?)");
    params.push(like, like);
  }
  const clause = where.join(" AND ");
  const [[count]] = await conn.execute(`SELECT COUNT(*) AS n FROM purchase_receipts r WHERE ${clause}`, params);
  const [rows] = await conn.execute(`${RECEIPT_SELECT} WHERE ${clause} ORDER BY r.receipt_date DESC, r.id DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`, params);
  return { rows: rows.map(mapReceipt), total: Number(count.n) };
}
