import "server-only";
import { db } from "@/lib/db/mysql";
import { STORE_BATCH_LIMIT } from "@/features/purchase/constants/purchase-constants";

// SQL only: stock transfers between two stores of the campus and their lines (0151), plus the read of what a store holds for the transfer
// screen. Insert-only: a transfer is never edited or deleted. Lists are bounded (rule 16) and campus-scoped. The stock itself (department_stock,
// stock_ledger) is written only by stockService.
const LINE_LIMIT = 200;

const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const isoTime = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const likeOf = (q) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

const mapTransfer = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  transferNo: r.transfer_no,
  fromDepartmentId: Number(r.from_department_id),
  fromDepartmentCode: r.from_department_code,
  fromDepartmentName: r.from_department_name,
  toDepartmentId: Number(r.to_department_id),
  toDepartmentCode: r.to_department_code,
  toDepartmentName: r.to_department_name,
  transferDate: isoDate(r.transfer_date),
  reason: r.reason ?? null,
  requestId: r.request_id ?? null,
  lineCount: Number(r.line_count ?? 0),
  createdAt: isoTime(r.created_at),
  createdBy: Number(r.created_by),
  createdByName: r.created_by_name ?? null,
});

const TRANSFER_SELECT = `SELECT t.id, t.campus_id, t.transfer_no, t.from_department_id, fd.code AS from_department_code, fd.name AS from_department_name,
            t.to_department_id, td.code AS to_department_code, td.name AS to_department_name, t.transfer_date, t.reason, t.request_id,
            t.created_at, t.created_by, u.display_name AS created_by_name,
            (SELECT COUNT(*) FROM stock_transfer_lines tl WHERE tl.transfer_id = t.id) AS line_count
       FROM stock_transfers t
       JOIN departments fd ON fd.id = t.from_department_id
       JOIN departments td ON td.id = t.to_department_id
       LEFT JOIN users u ON u.id = t.created_by`;

// Every NOT NULL column of stock_transfers is written (0151). from <> to is also a CHECK (chk_stock_transfers_stores).
export async function insertTransfer(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO stock_transfers (campus_id, transfer_no, from_department_id, to_department_id, transfer_date, reason, request_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.transferNo, d.fromDepartmentId, d.toDepartmentId, d.transferDate, d.reason ?? null, d.requestId ?? null, d.createdBy],
  );
  return result.insertId;
}

// One batch moved (quantity > 0, chk_stock_transfer_lines_quantity).
export async function insertTransferLine(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO stock_transfer_lines (transfer_id, line_no, item_id, batch_id, quantity) VALUES (?, ?, ?, ?, ?)", [
    d.transferId,
    d.lineNo,
    d.itemId,
    d.batchId,
    d.quantity,
  ]);
  return result.insertId;
}

// A transfer of this campus (or null).
export async function getTransfer(id, campusId, conn = db) {
  const [rows] = await conn.execute(`${TRANSFER_SELECT} WHERE t.id = ? AND t.campus_id = ? LIMIT 1`, [id, campusId]);
  return rows[0] ? mapTransfer(rows[0]) : null;
}

// The transfer a request key already made (a double click or a replay), or null.
export async function findTransferByRequestId(campusId, requestId, conn = db) {
  const [rows] = await conn.execute(`${TRANSFER_SELECT} WHERE t.campus_id = ? AND t.request_id = ? LIMIT 1`, [campusId, requestId]);
  return rows[0] ? mapTransfer(rows[0]) : null;
}

// A transfer's lines in line order, with the item and batch.
export async function listTransferLines(transferId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT tl.id, tl.line_no, tl.item_id, i.code AS item_code, i.name AS item_name, i.unit, tl.batch_id, b.batch_no, b.expiry_date, b.mrp, tl.quantity
       FROM stock_transfer_lines tl
       JOIN items i ON i.id = tl.item_id
       JOIN stock_batches b ON b.id = tl.batch_id
      WHERE tl.transfer_id = ? ORDER BY tl.line_no LIMIT ${LINE_LIMIT}`,
    [transferId],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    lineNo: Number(r.line_no),
    itemId: Number(r.item_id),
    itemCode: r.item_code,
    itemName: r.item_name,
    unit: r.unit,
    batchId: Number(r.batch_id),
    batchNo: r.batch_no,
    expiryDate: isoDate(r.expiry_date),
    mrp: String(r.mrp),
    quantity: Number(r.quantity),
  }));
}

// Transfers of a date range (transfer_date), newest first, with both stores and the line count. Filters: departmentId (a store on either
// side), fromDepartmentId, toDepartmentId, q (transfer number). Bounded: a page (limit / offset, as the goods receipt list).
export async function listTransfers(campusId, { from, to, departmentId, fromDepartmentId, toDepartmentId, q, limit, offset }, conn = db) {
  const where = ["t.campus_id = ?", "t.transfer_date BETWEEN ? AND ?"];
  const params = [campusId, from, to];
  // departmentId: a store on either side (the list's one store filter).
  if (departmentId) {
    where.push("(t.from_department_id = ? OR t.to_department_id = ?)");
    params.push(departmentId, departmentId);
  }
  if (fromDepartmentId) {
    where.push("t.from_department_id = ?");
    params.push(fromDepartmentId);
  }
  if (toDepartmentId) {
    where.push("t.to_department_id = ?");
    params.push(toDepartmentId);
  }
  if (q) {
    where.push("t.transfer_no LIKE ?");
    params.push(likeOf(q));
  }
  const clause = where.join(" AND ");
  const [[count]] = await conn.execute(`SELECT COUNT(*) AS n FROM stock_transfers t WHERE ${clause}`, params);
  const [rows] = await conn.execute(`${TRANSFER_SELECT} WHERE ${clause} ORDER BY t.transfer_date DESC, t.id DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`, params);
  return { rows: rows.map(mapTransfer), total: Number(count.n) };
}

// The batches a store of the campus holds (quantity above 0), for the transfer screen: item, batch, expiry, MRP and the store's quantity.
// Ordered by item name, then expiry (first to expire first). Bounded. Not locked: the transfer service locks what it moves.
export async function listStoreBatches(campusId, departmentId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT b.id, b.item_id, i.code AS item_code, i.name AS item_name, i.unit, b.batch_no, b.expiry_date, b.mrp, ds.qty_on_hand
       FROM department_stock ds
       JOIN stock_batches b ON b.id = ds.batch_id
       JOIN items i ON i.id = b.item_id
      WHERE ds.campus_id = ? AND ds.department_id = ? AND ds.qty_on_hand > 0
      ORDER BY i.name, b.expiry_date, b.batch_no LIMIT ${STORE_BATCH_LIMIT}`,
    [campusId, departmentId],
  );
  return rows.map((r) => ({
    batchId: Number(r.id),
    itemId: Number(r.item_id),
    itemCode: r.item_code,
    itemName: r.item_name,
    unit: r.unit,
    batchNo: r.batch_no,
    expiryDate: isoDate(r.expiry_date),
    mrp: String(r.mrp),
    qtyOnHand: Number(r.qty_on_hand),
  }));
}
