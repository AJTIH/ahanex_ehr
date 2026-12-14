import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only: purchase returns (debit notes) and their lines (0151), plus the reads of a goods receipt a return is made against. Insert-only: a
// return is never edited or deleted. Lists are bounded (rule 16) and campus-scoped. Money columns come back as the DECIMAL text ("123.45");
// the pool never turns them into floats.
const LINE_LIMIT = 200;
const RECEIPT_PICK_LIMIT = 200;

const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const isoTime = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const likeOf = (q) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

const mapReturn = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  returnNo: r.return_no,
  receiptId: Number(r.receipt_id),
  receiptNo: r.receipt_no,
  receiptDate: isoDate(r.receipt_date),
  supplierInvoiceNo: r.supplier_invoice_no,
  invoiceDate: isoDate(r.invoice_date),
  supplyType: r.supply_type,
  supplierId: Number(r.supplier_id),
  supplierCode: r.supplier_code,
  supplierName: r.supplier_name,
  supplierGstin: r.supplier_gstin ?? null,
  supplierStateCode: r.supplier_state_code ?? null,
  departmentId: Number(r.department_id),
  departmentName: r.department_name,
  returnDate: isoDate(r.return_date),
  supplierCreditNoteNo: r.supplier_credit_note_no ?? null,
  reason: r.reason,
  discountTotal: String(r.discount_total),
  taxableTotal: String(r.taxable_total),
  cgstTotal: String(r.cgst_total),
  sgstTotal: String(r.sgst_total),
  igstTotal: String(r.igst_total),
  roundOff: String(r.round_off),
  totalAmount: String(r.total_amount),
  requestId: r.request_id ?? null,
  lineCount: Number(r.line_count ?? 0),
  createdAt: isoTime(r.created_at),
  createdBy: Number(r.created_by),
  createdByName: r.created_by_name ?? null,
});

// The return with its receipt (number, dates, invoice, supply type), supplier, store and creator. Joined rows are only read, never locked.
const RETURN_SELECT = `SELECT t.id, t.campus_id, t.return_no, t.receipt_id, r.receipt_no, r.receipt_date, r.supplier_invoice_no, r.invoice_date, r.supply_type,
            t.supplier_id, s.code AS supplier_code, s.name AS supplier_name, s.gstin AS supplier_gstin, s.state_code AS supplier_state_code,
            t.department_id, d.name AS department_name, t.return_date, t.supplier_credit_note_no, t.reason, t.discount_total, t.taxable_total,
            t.cgst_total, t.sgst_total, t.igst_total, t.round_off, t.total_amount, t.request_id, t.created_at, t.created_by,
            u.display_name AS created_by_name,
            (SELECT COUNT(*) FROM purchase_return_lines rl WHERE rl.return_id = t.id) AS line_count
       FROM purchase_returns t
       JOIN purchase_receipts r ON r.id = t.receipt_id
       JOIN suppliers s ON s.id = t.supplier_id
       JOIN departments d ON d.id = t.department_id
       LEFT JOIN users u ON u.id = t.created_by`;

// Every NOT NULL column of purchase_returns is written (0151). total_amount = taxable_total + cgst_total + sgst_total + igst_total + round_off
// (chk_purchase_returns_amounts): the service passes exact figures. supplier_id and department_id are the receipt's (the service copies them).
export async function insertReturn(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO purchase_returns (campus_id, return_no, receipt_id, supplier_id, department_id, return_date, supplier_credit_note_no, reason,
            discount_total, taxable_total, cgst_total, sgst_total, igst_total, round_off, total_amount, request_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      d.campusId,
      d.returnNo,
      d.receiptId,
      d.supplierId,
      d.departmentId,
      d.returnDate,
      d.supplierCreditNoteNo ?? null,
      d.reason,
      d.discountTotal ?? "0.00",
      d.taxableTotal,
      d.cgstTotal,
      d.sgstTotal,
      d.igstTotal,
      d.roundOff,
      d.totalAmount,
      d.requestId ?? null,
      d.createdBy,
    ],
  );
  return result.insertId;
}

// One batch sent back. credit_quantity <= quantity (chk_purchase_return_lines_quantity); line_total = taxable + CGST + SGST + IGST and the
// line is CGST + SGST or IGST, never both (chk_purchase_return_lines_amounts / _split).
export async function insertReturnLine(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO purchase_return_lines (return_id, line_no, receipt_line_id, item_id, batch_id, quantity, credit_quantity, unit_cost, gst_rate,
            taxable_amount, cgst_amount, sgst_amount, igst_amount, line_total)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      d.returnId,
      d.lineNo,
      d.receiptLineId,
      d.itemId,
      d.batchId,
      d.quantity,
      d.creditQuantity,
      d.unitCost,
      d.gstRate ?? "0.00",
      d.taxableAmount,
      d.cgstAmount,
      d.sgstAmount,
      d.igstAmount,
      d.lineTotal,
    ],
  );
  return result.insertId;
}

// A return of this campus (or null).
export async function getReturn(id, campusId, conn = db) {
  const [rows] = await conn.execute(`${RETURN_SELECT} WHERE t.id = ? AND t.campus_id = ? LIMIT 1`, [id, campusId]);
  return rows[0] ? mapReturn(rows[0]) : null;
}

// The return a request key already made (a double click or a replay), or null.
export async function findReturnByRequestId(campusId, requestId, conn = db) {
  const [rows] = await conn.execute(`${RETURN_SELECT} WHERE t.campus_id = ? AND t.request_id = ? LIMIT 1`, [campusId, requestId]);
  return rows[0] ? mapReturn(rows[0]) : null;
}

// A return's lines in line order, with the item, batch and the receipt line they come from (its line number and HSN code).
export async function listReturnLines(returnId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT rl.id, rl.line_no, rl.receipt_line_id, pl.line_no AS receipt_line_no, pl.hsn_code, rl.item_id, i.code AS item_code, i.name AS item_name,
            i.unit, rl.batch_id, b.batch_no, b.expiry_date, rl.quantity, rl.credit_quantity, rl.unit_cost, rl.gst_rate, rl.taxable_amount,
            rl.cgst_amount, rl.sgst_amount, rl.igst_amount, rl.line_total
       FROM purchase_return_lines rl
       JOIN purchase_receipt_lines pl ON pl.id = rl.receipt_line_id
       JOIN items i ON i.id = rl.item_id
       JOIN stock_batches b ON b.id = rl.batch_id
      WHERE rl.return_id = ? ORDER BY rl.line_no LIMIT ${LINE_LIMIT}`,
    [returnId],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    lineNo: Number(r.line_no),
    receiptLineId: Number(r.receipt_line_id),
    receiptLineNo: Number(r.receipt_line_no),
    hsnCode: r.hsn_code ?? null,
    itemId: Number(r.item_id),
    itemCode: r.item_code,
    itemName: r.item_name,
    unit: r.unit,
    batchId: Number(r.batch_id),
    batchNo: r.batch_no,
    expiryDate: isoDate(r.expiry_date),
    quantity: Number(r.quantity),
    creditQuantity: Number(r.credit_quantity),
    unitCost: String(r.unit_cost),
    gstRate: String(r.gst_rate),
    taxableAmount: String(r.taxable_amount),
    cgstAmount: String(r.cgst_amount),
    sgstAmount: String(r.sgst_amount),
    igstAmount: String(r.igst_amount),
    lineTotal: String(r.line_total),
  }));
}

// Returns of a date range (return_date), newest first, with the receipt, supplier, store and line count. Filters: supplierId, q (return number
// or the supplier's credit note number). Bounded: a page (limit / offset, as the goods receipt list).
export async function listReturns(campusId, { from, to, supplierId, q, limit, offset }, conn = db) {
  const where = ["t.campus_id = ?", "t.return_date BETWEEN ? AND ?"];
  const params = [campusId, from, to];
  if (supplierId) {
    where.push("t.supplier_id = ?");
    params.push(supplierId);
  }
  if (q) {
    const like = likeOf(q);
    where.push("(t.return_no LIKE ? OR t.supplier_credit_note_no LIKE ?)");
    params.push(like, like);
  }
  const clause = where.join(" AND ");
  const [[count]] = await conn.execute(`SELECT COUNT(*) AS n FROM purchase_returns t WHERE ${clause}`, params);
  const [rows] = await conn.execute(`${RETURN_SELECT} WHERE ${clause} ORDER BY t.return_date DESC, t.id DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`, params);
  return { rows: rows.map(mapReturn), total: Number(count.n) };
}

// ---- the goods receipt a return is made against ----

const mapReceiptHeader = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  receiptNo: r.receipt_no,
  receiptDate: isoDate(r.receipt_date),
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
  totalAmount: String(r.total_amount),
});

const RECEIPT_HEADER_SELECT = `SELECT r.id, r.campus_id, r.receipt_no, r.receipt_date, r.supplier_id, s.code AS supplier_code, s.name AS supplier_name,
            s.gstin AS supplier_gstin, s.state_code AS supplier_state_code, r.department_id, d.name AS department_name, r.supply_type,
            r.supplier_invoice_no, r.invoice_date, r.total_amount
       FROM purchase_receipts r
       JOIN suppliers s ON s.id = r.supplier_id
       JOIN departments d ON d.id = r.department_id`;

// A goods receipt of this campus with its supplier, store and invoice (or null). Not locked: the return locks the receipt's lines.
export async function getReceiptForReturn(receiptId, campusId, conn = db) {
  const [rows] = await conn.execute(`${RECEIPT_HEADER_SELECT} WHERE r.id = ? AND r.campus_id = ? LIMIT 1`, [receiptId, campusId]);
  return rows[0] ? mapReceiptHeader(rows[0]) : null;
}

// Receipts of a date range for the return screen's picker, newest first, optionally of one supplier. Bounded.
export async function listReturnableReceipts(campusId, { from, to, supplierId = null }, conn = db) {
  const params = [campusId, from, to];
  if (supplierId) params.push(supplierId);
  const [rows] = await conn.execute(
    `${RECEIPT_HEADER_SELECT}
      WHERE r.campus_id = ? AND r.receipt_date BETWEEN ? AND ? ${supplierId ? "AND r.supplier_id = ?" : ""}
      ORDER BY r.receipt_date DESC, r.id DESC LIMIT ${RECEIPT_PICK_LIMIT}`,
    params,
  );
  return rows.map(mapReceiptHeader);
}

// The per-receipt mutex of a return: locks the goods receipt's own row (a record lock on the primary key, no gap lock), so two returns against
// the same receipt run one after the other. Receipts and their lines are never updated, so nothing else waits on this row; a goods receipt
// being saved meanwhile inserts other rows and never meets it. The caller has checked the receipt is of its campus (getReceiptForReturn).
export async function lockReceipt(receiptId, conn) {
  await conn.execute("SELECT id FROM purchase_receipts WHERE id = ? FOR UPDATE", [receiptId]);
}

// A receipt's lines in line order (along uk_purchase_receipt_lines_no (receipt_id, line_no), no filesort). A PLAIN read, no lock: the lines are
// immutable and were committed in the same transaction as their receipt, and the caller holds lockReceipt. (A locking read here took a gap lock
// after the receipt's last line, which could deadlock with a goods receipt inserting its lines while holding a batch this return locks.) The
// caller has checked the receipt is of its campus (getReceiptForReturn).
export async function getReceiptLinesForReturn(receiptId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT l.id, l.line_no, l.item_id, i.code AS item_code, i.name AS item_name, i.unit, l.hsn_code, l.batch_id, b.batch_no, b.expiry_date,
            l.quantity, l.free_quantity, l.unit_cost, l.mrp, l.gst_rate, l.taxable_amount, l.cgst_amount, l.sgst_amount, l.igst_amount, l.line_total
       FROM purchase_receipt_lines l
       JOIN items i ON i.id = l.item_id
       JOIN stock_batches b ON b.id = l.batch_id
      WHERE l.receipt_id = ? ORDER BY l.line_no LIMIT ${LINE_LIMIT}`,
    [receiptId],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    lineNo: Number(r.line_no),
    itemId: Number(r.item_id),
    itemCode: r.item_code,
    itemName: r.item_name,
    unit: r.unit,
    hsnCode: r.hsn_code ?? null,
    batchId: Number(r.batch_id),
    batchNo: r.batch_no,
    expiryDate: isoDate(r.expiry_date),
    quantity: Number(r.quantity),
    freeQuantity: Number(r.free_quantity),
    unitCost: String(r.unit_cost),
    mrp: String(r.mrp),
    gstRate: String(r.gst_rate),
    taxableAmount: String(r.taxable_amount),
    cgstAmount: String(r.cgst_amount),
    sgstAmount: String(r.sgst_amount),
    igstAmount: String(r.igst_amount),
    lineTotal: String(r.line_total),
  }));
}

// What earlier returns already took from each receipt line: Map receiptLineId -> { returnedQuantity, creditQuantity, taxable, cgst, sgst, igst }
// (quantities as integers, money as exact DECIMAL text; zero for a line with no return). This is return-rules' `creditedBefore` plus the
// quantity already sent back. `lock` adds FOR SHARE.
async function sumByReceiptLine(receiptLineIds, conn, lock) {
  const ids = [...new Set(receiptLineIds.map(Number))];
  const sums = new Map(ids.map((id) => [id, { returnedQuantity: 0, creditQuantity: 0, taxable: "0.00", cgst: "0.00", sgst: "0.00", igst: "0.00" }]));
  if (ids.length === 0) return sums;
  const [rows] = await conn.execute(
    `SELECT receipt_line_id, SUM(quantity) AS returned_quantity, SUM(credit_quantity) AS credit_quantity, SUM(taxable_amount) AS taxable,
            SUM(cgst_amount) AS cgst, SUM(sgst_amount) AS sgst, SUM(igst_amount) AS igst
       FROM purchase_return_lines
      WHERE receipt_line_id IN (${ids.map(() => "?").join(", ")})
      GROUP BY receipt_line_id${lock ? "\n      FOR SHARE" : ""}`,
    ids,
  );
  for (const r of rows) {
    sums.set(Number(r.receipt_line_id), {
      returnedQuantity: Number(r.returned_quantity),
      creditQuantity: Number(r.credit_quantity),
      taxable: String(r.taxable),
      cgst: String(r.cgst),
      sgst: String(r.sgst),
      igst: String(r.igst),
    });
  }
  return sums;
}

// The same sums as a LOCKING read (FOR SHARE), for the return being saved, inside its transaction (`conn` is required: there is no default). Under
// REPEATABLE READ a plain read would answer from the transaction's snapshot, which an earlier plain read (the request-key lookup) may have fixed
// before this transaction waited on the receipt lock - and so miss a return committed while it waited. FOR SHARE takes gap locks on
// idx_purchase_return_lines_receipt_line; the caller takes the debit note number (one row lock per campus) BEFORE calling this, so two returns
// never hold those gap locks at the same time (ledger Ruling 2). The gap locks are shared across campuses (the index is not per campus), which is
// safe today with one campus; revisit if a second campus is ever added.
export async function sumCreditedByReceiptLine(receiptLineIds, conn) {
  if (!conn) throw new Error("sumCreditedByReceiptLine runs inside the return's transaction: pass its connection.");
  return sumByReceiptLine(receiptLineIds, conn, true);
}

// The name the task brief uses for the same locking read.
export const sumReturnedByReceiptLine = sumCreditedByReceiptLine;

// The same sums as a plain read (no lock), for the return screen only: what it shows is checked again, under lock, when the return is saved.
export async function sumReturnedForView(receiptLineIds, conn = db) {
  return sumByReceiptLine(receiptLineIds, conn, false);
}

// What one store holds of each batch named (department_stock, plain read, no lock), for the return screen: Map batchId -> quantity (0 when the
// store holds none). The save locks and reads the store rows again through stockService.lockStoreBatches.
export async function storeQuantities(campusId, departmentId, batchIds, conn = db) {
  const ids = [...new Set(batchIds.map(Number))];
  const held = new Map(ids.map((id) => [id, 0]));
  if (ids.length === 0) return held;
  const [rows] = await conn.execute(
    `SELECT batch_id, qty_on_hand FROM department_stock
      WHERE campus_id = ? AND department_id = ? AND batch_id IN (${ids.map(() => "?").join(", ")})`,
    [campusId, departmentId, ...ids],
  );
  for (const r of rows) held.set(Number(r.batch_id), Number(r.qty_on_hand));
  return held;
}
