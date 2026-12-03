import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only: stock batches, the ledger, adjustments and purchase receipts. The ledger, adjustments, receipts and receipt lines are
// insert-only; a batch's quantity changes only together with a ledger row (the service does both in one transaction).
const BATCH_LIMIT = 3000;
const LEDGER_LIMIT = 500;
const RECEIPT_LIMIT = 100;

const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const isoTime = (v) => (v instanceof Date ? v.toISOString() : String(v));

const mapBatch = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  itemId: Number(r.item_id),
  itemCode: r.item_code,
  itemName: r.item_name,
  unit: r.unit,
  batchNo: r.batch_no,
  expiryDate: isoDate(r.expiry_date),
  unitCost: String(r.unit_cost),
  mrp: String(r.mrp),
  qtyOnHand: Number(r.qty_on_hand),
});

const BATCH_SELECT = `SELECT b.id, b.campus_id, b.item_id, i.code AS item_code, i.name AS item_name, i.unit, b.batch_no, b.expiry_date, b.unit_cost, b.mrp, b.qty_on_hand
       FROM stock_batches b JOIN items i ON i.id = b.item_id`;

// Batches with stock on hand (the stock screen). Bounded.
export async function listStockedBatches(campusId, conn = db) {
  const [rows] = await conn.execute(`${BATCH_SELECT} WHERE b.campus_id = ? AND b.qty_on_hand > 0 ORDER BY i.name, b.expiry_date, b.batch_no LIMIT ${BATCH_LIMIT}`, [campusId]);
  return rows.map(mapBatch);
}

// A batch of an item by its number, locked for the rest of the transaction (a receipt adds to it).
export async function getBatchByNoForUpdate(campusId, itemId, batchNo, conn = db) {
  const [rows] = await conn.execute(`${BATCH_SELECT} WHERE b.campus_id = ? AND b.item_id = ? AND b.batch_no = ? LIMIT 1 FOR UPDATE`, [campusId, itemId, batchNo]);
  return rows[0] ? mapBatch(rows[0]) : null;
}

// A batch by id, locked (an issue or an adjustment takes from it).
export async function getBatchForUpdate(id, conn = db) {
  const [rows] = await conn.execute(`${BATCH_SELECT} WHERE b.id = ? LIMIT 1 FOR UPDATE`, [id]);
  return rows[0] ? mapBatch(rows[0]) : null;
}

export async function insertBatch(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO stock_batches (campus_id, item_id, batch_no, expiry_date, unit_cost, mrp, qty_on_hand) VALUES (?, ?, ?, ?, ?, ?, ?)", [
    d.campusId,
    d.itemId,
    d.batchNo,
    d.expiryDate,
    d.unitCost,
    d.mrp,
    d.qtyOnHand,
  ]);
  return result.insertId;
}

export async function setBatchQuantity(id, qtyOnHand, conn = db) {
  await conn.execute("UPDATE stock_batches SET qty_on_hand = ? WHERE id = ?", [qtyOnHand, id]);
}

export async function insertLedger(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO stock_ledger (campus_id, item_id, batch_id, movement_type, quantity, balance_after, source_type, source_id, reason, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.itemId, d.batchId, d.movementType, d.quantity, d.balanceAfter, d.sourceType, d.sourceId, d.reason, d.createdBy],
  );
  return result.insertId;
}

export async function insertAdjustment(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO stock_adjustments (campus_id, item_id, batch_id, kind, quantity, reason, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)", [
    d.campusId,
    d.itemId,
    d.batchId,
    d.kind,
    d.quantity,
    d.reason,
    d.createdBy,
  ]);
  return result.insertId;
}

// ---- department stock (a stockable department keeps its own stock, by batch) ----

// The active stockable departments of the campus: [{ id, code, name, organizationName }].
export async function listStockableDepartments(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT d.id, d.code, d.name, o.name AS organization_name
       FROM departments d JOIN organizations o ON o.id = d.organization_id
      WHERE o.campus_id = ? AND d.is_stockable = 1 AND d.is_active = 1 ORDER BY d.name LIMIT 200`,
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), code: r.code, name: r.name, organizationName: r.organization_name }));
}

// One stockable, active department of the campus (or null).
export async function getStockableDepartment(campusId, id, conn = db) {
  const [rows] = await conn.execute(
    `SELECT d.id, d.code, d.name FROM departments d JOIN organizations o ON o.id = d.organization_id
      WHERE d.id = ? AND o.campus_id = ? AND d.is_stockable = 1 AND d.is_active = 1 LIMIT 1`,
    [id, campusId],
  );
  return rows[0] ? { id: Number(rows[0].id), code: rows[0].code, name: rows[0].name } : null;
}

// Adds to a department's quantity of a batch (creating the row when new) and returns the new quantity. Locked for the rest of the transaction.
export async function addDepartmentStock({ campusId, departmentId, batchId, quantity }, conn = db) {
  await conn.execute(
    `INSERT INTO department_stock (campus_id, department_id, batch_id, qty_on_hand) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE qty_on_hand = qty_on_hand + VALUES(qty_on_hand)`,
    [campusId, departmentId, batchId, quantity],
  );
  const [rows] = await conn.execute("SELECT qty_on_hand FROM department_stock WHERE department_id = ? AND batch_id = ? FOR UPDATE", [departmentId, batchId]);
  return Number(rows[0].qty_on_hand);
}

export async function insertDepartmentLedger(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO department_stock_ledger (campus_id, department_id, item_id, batch_id, movement_type, quantity, balance_after, source_type, source_id, reason, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.departmentId, d.itemId, d.batchId, d.movementType, d.quantity, d.balanceAfter, d.sourceType, d.sourceId, d.reason, d.createdBy],
  );
  return result.insertId;
}

// The batches a department holds (quantity above 0), for one department or all stockable ones. Bounded.
export async function listDepartmentStock(campusId, departmentId = null, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ds.department_id, d.name AS department_name, ds.batch_id, ds.qty_on_hand, b.batch_no, b.expiry_date, b.unit_cost, b.mrp,
            i.id AS item_id, i.code AS item_code, i.name AS item_name, i.unit
       FROM department_stock ds
       JOIN departments d ON d.id = ds.department_id
       JOIN stock_batches b ON b.id = ds.batch_id
       JOIN items i ON i.id = b.item_id
      WHERE ds.campus_id = ? AND ds.qty_on_hand > 0 ${departmentId ? "AND ds.department_id = ?" : ""}
      ORDER BY d.name, i.name, b.expiry_date, b.batch_no LIMIT ${BATCH_LIMIT}`,
    departmentId ? [campusId, departmentId] : [campusId],
  );
  return rows.map((r) => ({
    departmentId: Number(r.department_id),
    departmentName: r.department_name,
    batchId: Number(r.batch_id),
    qtyOnHand: Number(r.qty_on_hand),
    batchNo: r.batch_no,
    expiryDate: r.expiry_date == null ? null : r.expiry_date instanceof Date ? r.expiry_date.toISOString().slice(0, 10) : String(r.expiry_date).slice(0, 10),
    unitCost: String(r.unit_cost),
    mrp: String(r.mrp),
    itemId: Number(r.item_id),
    itemCode: r.item_code,
    itemName: r.item_name,
    unit: r.unit,
  }));
}

// Does a department hold any stock? (a stockable department that does cannot be switched off or deactivated)
export async function departmentHoldsStock(departmentId, conn = db) {
  const [rows] = await conn.execute("SELECT 1 FROM department_stock WHERE department_id = ? AND qty_on_hand > 0 LIMIT 1", [departmentId]);
  return rows.length > 0;
}

// The ledger, newest first, for a date range (and an item when given). Bounded by date and by LIMIT.
export async function listLedger(campusId, { itemId = null, from, to }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT l.id, l.item_id, i.code AS item_code, i.name AS item_name, i.unit, b.batch_no, l.movement_type, l.quantity, l.balance_after,
            l.source_type, l.source_id, l.reason, l.created_at, u.display_name AS created_by_name
       FROM stock_ledger l
       JOIN items i ON i.id = l.item_id
       JOIN stock_batches b ON b.id = l.batch_id
       LEFT JOIN users u ON u.id = l.created_by
      WHERE l.campus_id = ? AND l.created_at >= ? AND l.created_at < DATE_ADD(?, INTERVAL 1 DAY) ${itemId ? "AND l.item_id = ?" : ""}
      ORDER BY l.id DESC LIMIT ${LEDGER_LIMIT}`,
    itemId ? [campusId, from, to, itemId] : [campusId, from, to],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    itemId: Number(r.item_id),
    itemCode: r.item_code,
    itemName: r.item_name,
    unit: r.unit,
    batchNo: r.batch_no,
    movementType: r.movement_type,
    quantity: Number(r.quantity),
    balanceAfter: Number(r.balance_after),
    sourceType: r.source_type,
    sourceId: Number(r.source_id),
    reason: r.reason ?? null,
    createdAt: isoTime(r.created_at),
    createdByName: r.created_by_name ?? null,
  }));
}

// ---- purchase receipts ----
export async function insertReceipt(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO purchase_receipts (campus_id, receipt_no, supplier_id, supplier_invoice_no, invoice_date, receipt_date, total_amount, notes, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.receiptNo, d.supplierId, d.supplierInvoiceNo, d.invoiceDate, d.receiptDate, d.totalAmount, d.notes, d.createdBy],
  );
  return result.insertId;
}

export async function insertReceiptLine(d, conn = db) {
  await conn.execute(
    `INSERT INTO purchase_receipt_lines (receipt_id, line_no, item_id, batch_id, quantity, unit_cost, mrp, expiry_date, line_amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.receiptId, d.lineNo, d.itemId, d.batchId, d.quantity, d.unitCost, d.mrp, d.expiryDate, d.lineAmount],
  );
}

// Receipts of a date range, newest first, with the supplier and the number of lines. Bounded.
export async function listReceipts(campusId, { from, to }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT r.id, r.receipt_no, r.supplier_invoice_no, r.invoice_date, r.receipt_date, r.total_amount, r.created_at, s.name AS supplier_name,
            (SELECT COUNT(*) FROM purchase_receipt_lines l WHERE l.receipt_id = r.id) AS line_count
       FROM purchase_receipts r JOIN suppliers s ON s.id = r.supplier_id
      WHERE r.campus_id = ? AND r.receipt_date BETWEEN ? AND ?
      ORDER BY r.id DESC LIMIT ${RECEIPT_LIMIT}`,
    [campusId, from, to],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    receiptNo: r.receipt_no,
    supplierName: r.supplier_name,
    supplierInvoiceNo: r.supplier_invoice_no,
    invoiceDate: isoDate(r.invoice_date),
    receiptDate: isoDate(r.receipt_date),
    totalAmount: String(r.total_amount),
    lineCount: Number(r.line_count),
    createdAt: isoTime(r.created_at),
  }));
}
