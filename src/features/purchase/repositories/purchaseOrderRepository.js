import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only: purchase_orders and purchase_order_lines (and a read of the receipts made against an order). Lists are bounded (rule 16).
// Money columns come back as the DECIMAL text ("123.45"); the pool never turns them into floats.
const LINE_LIMIT = 200;
const RECEIPT_LIMIT = 200;
const COST_LIMIT = 5000;
const OPEN_LIMIT = 200;

const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const isoTime = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));

const mapPo = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  poNo: r.po_no,
  poType: r.po_type,
  supplierId: Number(r.supplier_id),
  supplierCode: r.supplier_code,
  supplierName: r.supplier_name,
  supplierGstin: r.supplier_gstin ?? null,
  supplierStateCode: r.supplier_state_code ?? null,
  departmentId: Number(r.department_id),
  departmentName: r.department_name,
  poDate: isoDate(r.po_date),
  expectedDate: isoDate(r.expected_date),
  status: r.status,
  supplyType: r.supply_type,
  subtotal: String(r.subtotal),
  discountTotal: String(r.discount_total),
  taxableTotal: String(r.taxable_total),
  cgstTotal: String(r.cgst_total),
  sgstTotal: String(r.sgst_total),
  igstTotal: String(r.igst_total),
  roundOff: String(r.round_off),
  totalAmount: String(r.total_amount),
  notes: r.notes ?? null,
  issuedAt: isoTime(r.issued_at),
  closedAt: isoTime(r.closed_at),
  closeReason: r.close_reason ?? null,
  cancelledAt: isoTime(r.cancelled_at),
  cancelReason: r.cancel_reason ?? null,
  requestId: r.request_id ?? null,
  createdAt: isoTime(r.created_at),
});

const PO_SELECT = `SELECT p.id, p.campus_id, p.po_no, p.po_type, p.supplier_id, s.code AS supplier_code, s.name AS supplier_name, s.gstin AS supplier_gstin,
            s.state_code AS supplier_state_code, p.department_id, d.name AS department_name, p.po_date, p.expected_date, p.status, p.supply_type,
            p.subtotal, p.discount_total, p.taxable_total, p.cgst_total, p.sgst_total, p.igst_total, p.round_off, p.total_amount, p.notes,
            p.issued_at, p.closed_at, p.close_reason, p.cancelled_at, p.cancel_reason, p.request_id, p.created_at
       FROM purchase_orders p
       JOIN suppliers s ON s.id = p.supplier_id
       JOIN departments d ON d.id = p.department_id`;

// The clinic's own GST registration: { stateCode, gstin, name } (state_code / gstin may be null until Settings has them).
export async function getCampusTax(campusId, conn = db) {
  const [rows] = await conn.execute("SELECT name, state_code, gstin FROM campuses WHERE id = ? LIMIT 1", [campusId]);
  if (!rows[0]) return null;
  return { name: rows[0].name, stateCode: rows[0].state_code ?? null, gstin: rows[0].gstin ?? null };
}

export async function getPo(id, conn = db) {
  const [rows] = await conn.execute(`${PO_SELECT} WHERE p.id = ? LIMIT 1`, [id]);
  return rows[0] ? mapPo(rows[0]) : null;
}

// The PO row locked for the rest of the transaction (a status change or an edit).
export async function getPoForUpdate(id, conn) {
  const [rows] = await conn.execute(`${PO_SELECT} WHERE p.id = ? LIMIT 1 FOR UPDATE OF p`, [id]);
  return rows[0] ? mapPo(rows[0]) : null;
}

// The PO a request key already made (a double click or a replay), or null.
export async function findPoByRequestId(campusId, requestId, conn = db) {
  const [rows] = await conn.execute(`${PO_SELECT} WHERE p.campus_id = ? AND p.request_id = ? LIMIT 1`, [campusId, requestId]);
  return rows[0] ? mapPo(rows[0]) : null;
}

export async function insertPo(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO purchase_orders (campus_id, po_no, po_type, supplier_id, department_id, po_date, expected_date, status, supply_type,
            subtotal, discount_total, taxable_total, cgst_total, sgst_total, igst_total, round_off, total_amount, notes,
            issued_at, issued_by, request_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, IF(? IS NULL, NULL, UTC_TIMESTAMP(3)), ?, ?, ?)`,
    [
      d.campusId,
      d.poNo,
      d.poType,
      d.supplierId,
      d.departmentId,
      d.poDate,
      d.expectedDate ?? null,
      d.status,
      d.supplyType,
      d.subtotal,
      d.discountTotal,
      d.taxableTotal,
      d.cgstTotal,
      d.sgstTotal,
      d.igstTotal,
      d.roundOff,
      d.totalAmount,
      d.notes ?? null,
      d.issuedBy ?? null,
      d.issuedBy ?? null,
      d.requestId ?? null,
      d.createdBy,
    ],
  );
  return result.insertId;
}

// Rewrites a draft header (number, type, request key and creator never change). issuedBy set = issued now (issued_at = now).
export async function updatePoHeader(id, d, conn = db) {
  await conn.execute(
    `UPDATE purchase_orders SET supplier_id = ?, department_id = ?, po_date = ?, expected_date = ?, status = ?, supply_type = ?,
            subtotal = ?, discount_total = ?, taxable_total = ?, cgst_total = ?, sgst_total = ?, igst_total = ?, round_off = ?, total_amount = ?, notes = ?,
            issued_at = IF(? IS NULL, NULL, UTC_TIMESTAMP(3)), issued_by = ?
      WHERE id = ?`,
    [
      d.supplierId,
      d.departmentId,
      d.poDate,
      d.expectedDate ?? null,
      d.status,
      d.supplyType,
      d.subtotal,
      d.discountTotal,
      d.taxableTotal,
      d.cgstTotal,
      d.sgstTotal,
      d.igstTotal,
      d.roundOff,
      d.totalAmount,
      d.notes ?? null,
      d.issuedBy ?? null,
      d.issuedBy ?? null,
      id,
    ],
  );
}

export async function insertPoLine(d, conn = db) {
  await conn.execute(
    `INSERT INTO purchase_order_lines (po_id, line_no, item_id, hsn_code, ordered_quantity, unit_cost, discount_percent, gst_rate,
            taxable_amount, cgst_amount, sgst_amount, igst_amount, line_total)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.poId, d.lineNo, d.itemId, d.hsnCode ?? null, d.orderedQuantity, d.unitCost, d.discountPercent, d.gstRate, d.taxableAmount, d.cgstAmount, d.sgstAmount, d.igstAmount, d.lineTotal],
  );
}

// A draft has nothing received, so its lines can be replaced.
export async function deletePoLines(poId, conn = db) {
  await conn.execute("DELETE FROM purchase_order_lines WHERE po_id = ?", [poId]);
}

export async function listPoLines(poId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT l.id, l.line_no, l.item_id, i.code AS item_code, i.name AS item_name, i.unit, l.hsn_code, l.ordered_quantity, l.received_quantity,
            l.unit_cost, l.discount_percent, l.gst_rate, l.taxable_amount, l.cgst_amount, l.sgst_amount, l.igst_amount, l.line_total
       FROM purchase_order_lines l JOIN items i ON i.id = l.item_id
      WHERE l.po_id = ? ORDER BY l.line_no LIMIT ${LINE_LIMIT}`,
    [poId],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    lineNo: Number(r.line_no),
    itemId: Number(r.item_id),
    itemCode: r.item_code,
    itemName: r.item_name,
    unit: r.unit,
    hsnCode: r.hsn_code ?? null,
    orderedQuantity: Number(r.ordered_quantity),
    receivedQuantity: Number(r.received_quantity),
    unitCost: String(r.unit_cost),
    discountPercent: String(r.discount_percent),
    gstRate: String(r.gst_rate),
    taxableAmount: String(r.taxable_amount),
    cgstAmount: String(r.cgst_amount),
    sgstAmount: String(r.sgst_amount),
    igstAmount: String(r.igst_amount),
    lineTotal: String(r.line_total),
  }));
}

// The goods receipts made against a PO, oldest first.
export async function listPoReceipts(poId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT id, receipt_no, supplier_invoice_no, receipt_date, total_amount, created_at
       FROM purchase_receipts WHERE po_id = ? ORDER BY id LIMIT ${RECEIPT_LIMIT}`,
    [poId],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    receiptNo: r.receipt_no,
    supplierInvoiceNo: r.supplier_invoice_no,
    receiptDate: isoDate(r.receipt_date),
    totalAmount: String(r.total_amount),
    createdAt: isoTime(r.created_at),
  }));
}

// Purchase orders of a date range (po_date), newest first. Filters: status, supplierId, departmentId, poType, q (PO number). Bounded: a page.
export async function listPos(campusId, { status, supplierId, departmentId, poType, q, from, to, limit, offset }, conn = db) {
  const where = ["p.campus_id = ?", "p.po_date BETWEEN ? AND ?"];
  const params = [campusId, from, to];
  if (status) {
    where.push("p.status = ?");
    params.push(status);
  }
  if (supplierId) {
    where.push("p.supplier_id = ?");
    params.push(supplierId);
  }
  if (departmentId) {
    where.push("p.department_id = ?");
    params.push(departmentId);
  }
  if (poType) {
    where.push("p.po_type = ?");
    params.push(poType);
  }
  if (q) {
    where.push("p.po_no LIKE ?");
    params.push(`%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  }
  const clause = where.join(" AND ");
  const [[count]] = await conn.execute(`SELECT COUNT(*) AS n FROM purchase_orders p WHERE ${clause}`, params);
  const [rows] = await conn.execute(`${PO_SELECT} WHERE ${clause} ORDER BY p.po_date DESC, p.id DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`, params);
  return { rows: rows.map(mapPo), total: Number(count.n) };
}

// A status change. The service has locked the row and checked the transition; the who / when / reason columns go with it (the table's checks need them).
export async function markIssued(id, userId, conn = db) {
  await conn.execute("UPDATE purchase_orders SET status = 'ISSUED', issued_at = UTC_TIMESTAMP(3), issued_by = ? WHERE id = ?", [userId, id]);
}

export async function markCancelled(id, userId, reason, conn = db) {
  await conn.execute("UPDATE purchase_orders SET status = 'CANCELLED', cancelled_at = UTC_TIMESTAMP(3), cancelled_by = ?, cancel_reason = ? WHERE id = ?", [userId, reason, id]);
}

export async function markClosed(id, userId, reason, conn = db) {
  await conn.execute("UPDATE purchase_orders SET status = 'CLOSED', closed_at = UTC_TIMESTAMP(3), closed_by = ?, close_reason = ? WHERE id = ?", [userId, reason, id]);
}

// ---- goods receipt against a PO (called by the goods receipt service inside its transaction, after it locked the PO row) ----

// The PO's lines locked in id order (the PO row is locked first, so two receipts of one PO queue up and the second sees the first's quantities).
// Only purchase_order_lines rows are locked: no join.
export async function getPoLinesForUpdate(poId, conn) {
  const [rows] = await conn.execute(
    `SELECT id, po_id, line_no, item_id, hsn_code, ordered_quantity, received_quantity, unit_cost, discount_percent, gst_rate
       FROM purchase_order_lines WHERE po_id = ? ORDER BY id LIMIT ${LINE_LIMIT} FOR UPDATE`,
    [poId],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    poId: Number(r.po_id),
    lineNo: Number(r.line_no),
    itemId: Number(r.item_id),
    hsnCode: r.hsn_code ?? null,
    orderedQuantity: Number(r.ordered_quantity),
    receivedQuantity: Number(r.received_quantity),
    unitCost: String(r.unit_cost),
    discountPercent: String(r.discount_percent),
    gstRate: String(r.gst_rate),
  }));
}

// Adds received (billed) quantity to a locked PO line. The WHERE refuses to pass the ordered quantity (as does chk_purchase_order_lines_quantity);
// returns false when nothing was changed, and the service refuses then.
export async function addReceivedQuantity(lineId, quantity, conn) {
  const [result] = await conn.execute(
    "UPDATE purchase_order_lines SET received_quantity = received_quantity + ? WHERE id = ? AND received_quantity + ? <= ordered_quantity",
    [quantity, lineId, quantity],
  );
  return result.affectedRows === 1;
}

// The PO's status after a receipt: PARTLY_RECEIVED, or CLOSED (fully received) with who / when / why (chk_purchase_orders_closed needs them).
export async function markReceiptStatus(id, status, userId, closeReason, conn) {
  if (status === "CLOSED") {
    await conn.execute("UPDATE purchase_orders SET status = 'CLOSED', closed_at = UTC_TIMESTAMP(3), closed_by = ?, close_reason = ? WHERE id = ?", [userId, closeReason, id]);
  } else {
    await conn.execute("UPDATE purchase_orders SET status = ? WHERE id = ?", [status, id]);
  }
}

// Issued and partly received POs of the campus, oldest first, with the quantity still to receive (the goods receipt screen's pending list). Bounded.
export async function listOpenPos(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT p.id, p.po_no, p.po_date, p.status, p.supplier_id, s.name AS supplier_name, p.department_id, d.name AS department_name,
            (SELECT COALESCE(SUM(l.ordered_quantity - l.received_quantity), 0) FROM purchase_order_lines l WHERE l.po_id = p.id) AS outstanding
       FROM purchase_orders p
       JOIN suppliers s ON s.id = p.supplier_id
       JOIN departments d ON d.id = p.department_id
      WHERE p.campus_id = ? AND p.status IN ('ISSUED', 'PARTLY_RECEIVED')
      ORDER BY p.po_date, p.id LIMIT ${OPEN_LIMIT}`,
    [campusId],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    poNo: r.po_no,
    poDate: isoDate(r.po_date),
    status: r.status,
    supplierId: Number(r.supplier_id),
    supplierName: r.supplier_name,
    departmentId: Number(r.department_id),
    departmentName: r.department_name,
    outstanding: Number(r.outstanding),
  }));
}

// The unit cost of each item's most recent receipt line of the campus: Map(itemId -> "12.50"). Items never received are absent.
export async function lastCostsByItem(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT l.item_id, l.unit_cost
       FROM purchase_receipt_lines l
       JOIN (SELECT rl.item_id, MAX(rl.id) AS last_id
               FROM purchase_receipt_lines rl JOIN purchase_receipts r ON r.id = rl.receipt_id
              WHERE r.campus_id = ? GROUP BY rl.item_id) m ON m.last_id = l.id
      LIMIT ${COST_LIMIT}`,
    [campusId],
  );
  return new Map(rows.map((r) => [Number(r.item_id), String(r.unit_cost)]));
}
