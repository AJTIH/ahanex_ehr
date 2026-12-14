import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only: stock batches (identity: item, number, expiry, cost, MRP, GST), the stock each store (department) holds of a batch, the ledger and
// adjustments. The ledger and adjustments are insert-only. A store's quantity of a batch (department_stock) changes only together with a ledger
// row naming that store (the service does both in one transaction). Purchase receipts live in purchase/repositories/goodsReceiptRepository.js.
// stock_batches.qty_on_hand is retired (0147) and is neither read nor written here.
const BATCH_LIMIT = 3000;
const LEDGER_LIMIT = 500;

const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const isoTime = (v) => (v instanceof Date ? v.toISOString() : String(v));

// A batch's identity (no quantity: the quantity is per store, in department_stock).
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
  gstRate: String(r.gst_rate ?? "0.00"),
});

const BATCH_COLUMNS = "b.id, b.campus_id, b.item_id, i.code AS item_code, i.name AS item_name, i.unit, b.batch_no, b.expiry_date, b.unit_cost, b.mrp, b.gst_rate";
const BATCH_SELECT = `SELECT ${BATCH_COLUMNS} FROM stock_batches b JOIN items i ON i.id = b.item_id`;

// The stock held, one row per store and batch with a quantity above 0, for every store of the campus or one (`departmentId`). Bounded.
// Each row is the batch (id = the batch's id, also as batchId) with departmentId, departmentName and qtyOnHand (that store's quantity).
export async function listStockedBatches(campusId, { departmentId = null } = {}, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${BATCH_COLUMNS}, ds.department_id, d.name AS department_name, ds.qty_on_hand
       FROM department_stock ds
       JOIN stock_batches b ON b.id = ds.batch_id
       JOIN items i ON i.id = b.item_id
       JOIN departments d ON d.id = ds.department_id
      WHERE ds.campus_id = ? AND ds.qty_on_hand > 0 ${departmentId ? "AND ds.department_id = ?" : ""}
      ORDER BY i.name, b.expiry_date, b.batch_no, d.name LIMIT ${BATCH_LIMIT}`,
    departmentId ? [campusId, departmentId] : [campusId],
  );
  return rows.map((r) => ({ ...mapBatch(r), batchId: Number(r.id), departmentId: Number(r.department_id), departmentName: r.department_name, qtyOnHand: Number(r.qty_on_hand) }));
}

// A batch of an item by its number, locked for the rest of the transaction (a receipt adds to it).
export async function getBatchByNoForUpdate(campusId, itemId, batchNo, conn = db) {
  const [rows] = await conn.execute(`${BATCH_SELECT} WHERE b.campus_id = ? AND b.item_id = ? AND b.batch_no = ? LIMIT 1 FOR UPDATE`, [campusId, itemId, batchNo]);
  return rows[0] ? mapBatch(rows[0]) : null;
}

// A batch by id, locked (a sale, an issue or an adjustment takes from it).
export async function getBatchForUpdate(id, conn = db) {
  const [rows] = await conn.execute(`${BATCH_SELECT} WHERE b.id = ? LIMIT 1 FOR UPDATE`, [id]);
  return rows[0] ? mapBatch(rows[0]) : null;
}

export async function insertBatch(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO stock_batches (campus_id, item_id, batch_no, expiry_date, unit_cost, mrp, gst_rate) VALUES (?, ?, ?, ?, ?, ?, ?)", [
    d.campusId,
    d.itemId,
    d.batchNo,
    d.expiryDate,
    d.unitCost,
    d.mrp,
    d.gstRate ?? "0.00",
  ]);
  return result.insertId;
}

// A store's quantity of a batch, locked for the rest of the transaction. The row is created at 0 when the store has never held the batch
// (so there is always a row to lock), then read with FOR UPDATE.
export async function getStockForUpdate({ campusId, departmentId, batchId }, conn) {
  await conn.execute(
    `INSERT INTO department_stock (campus_id, department_id, batch_id, qty_on_hand) VALUES (?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE qty_on_hand = qty_on_hand`,
    [campusId, departmentId, batchId],
  );
  const [rows] = await conn.execute("SELECT qty_on_hand FROM department_stock WHERE campus_id = ? AND department_id = ? AND batch_id = ? FOR UPDATE", [campusId, departmentId, batchId]);
  return Number(rows[0].qty_on_hand);
}

// Sets a store's quantity of a batch (the row was locked by getStockForUpdate). Always together with an insertLedger row.
export async function setStockQuantity({ campusId, departmentId, batchId, quantity }, conn) {
  await conn.execute("UPDATE department_stock SET qty_on_hand = ? WHERE campus_id = ? AND department_id = ? AND batch_id = ?", [quantity, campusId, departmentId, batchId]);
}

// One movement of one store's stock of a batch. balanceAfter is that store's quantity after the movement.
export async function insertLedger(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO stock_ledger (campus_id, department_id, item_id, batch_id, movement_type, quantity, balance_after, source_type, source_id, reason, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.departmentId, d.itemId, d.batchId, d.movementType, d.quantity, d.balanceAfter, d.sourceType, d.sourceId, d.reason, d.createdBy],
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

// ---- stores (departments with is_store = 1) ----

// The active stores of the campus: [{ id, code, name, organizationName }].
export async function listStockableDepartments(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT d.id, d.code, d.name, o.name AS organization_name
       FROM departments d JOIN organizations o ON o.id = d.organization_id
      WHERE o.campus_id = ? AND d.is_store = 1 AND d.is_active = 1 ORDER BY d.name LIMIT 200`,
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), code: r.code, name: r.name, organizationName: r.organization_name }));
}

// One active store of the campus (or null).
export async function getStockableDepartment(campusId, id, conn = db) {
  const [rows] = await conn.execute(
    `SELECT d.id, d.code, d.name FROM departments d JOIN organizations o ON o.id = d.organization_id
      WHERE d.id = ? AND o.campus_id = ? AND d.is_store = 1 AND d.is_active = 1 LIMIT 1`,
    [id, campusId],
  );
  return rows[0] ? { id: Number(rows[0].id), code: rows[0].code, name: rows[0].name } : null;
}

// Does a department hold any stock? (a store that does cannot be switched off or deactivated)
export async function departmentHoldsStock(departmentId, conn = db) {
  const [rows] = await conn.execute("SELECT 1 FROM department_stock WHERE department_id = ? AND qty_on_hand > 0 LIMIT 1", [departmentId]);
  return rows.length > 0;
}

// The ledger, newest first, for a date range (and an item and/or a store when given). Bounded by date and by LIMIT. Ordered by time, then id:
// 0147 copied the old department ledger rows in with new ids, so the id alone is not the order of events.
export async function listLedger(campusId, { itemId = null, departmentId = null, from, to }, conn = db) {
  const params = [campusId, from, to];
  if (itemId) params.push(itemId);
  if (departmentId) params.push(departmentId);
  const [rows] = await conn.execute(
    `SELECT l.id, l.department_id, d.name AS department_name, l.item_id, i.code AS item_code, i.name AS item_name, i.unit, b.batch_no, l.movement_type, l.quantity, l.balance_after,
            l.source_type, l.source_id, l.reason, l.created_at, u.display_name AS created_by_name
       FROM stock_ledger l
       JOIN items i ON i.id = l.item_id
       JOIN stock_batches b ON b.id = l.batch_id
       JOIN departments d ON d.id = l.department_id
       LEFT JOIN users u ON u.id = l.created_by
      WHERE l.campus_id = ? AND l.created_at >= ? AND l.created_at < DATE_ADD(?, INTERVAL 1 DAY) ${itemId ? "AND l.item_id = ?" : ""} ${departmentId ? "AND l.department_id = ?" : ""}
      ORDER BY l.created_at DESC, l.id DESC LIMIT ${LEDGER_LIMIT}`,
    params,
  );
  return rows.map((r) => ({
    id: Number(r.id),
    departmentId: Number(r.department_id),
    departmentName: r.department_name,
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
