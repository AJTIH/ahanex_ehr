import "server-only";
import { PAGE_SIZE } from "@/features/pharmacy/constants/pharmacy-constants";

// SQL only: pharmacy sale returns (credit notes) and their lines (0152), plus the reads of a sale a return is made against. Insert-only: a return
// is never edited or deleted. Every function takes the connection first (the service's transaction, or the pool for a plain read): there is no
// default, so no read silently runs outside the transaction. Lists are bounded (rule 16) and campus-scoped. Money comes back as the DECIMAL text
// ("123.45"): the pool never turns it into a float.
//
// Lock order of a sale return (the service follows it): 1. lockSale (the sale row), 2. stockService.lockStoreBatches (batch id ascending, then
// the store row, department id ascending), 3. the credit note number (one row per campus), 4. sumReturnedBySaleLine (FOR SHARE). Take the number BEFORE the sum: the sum's FOR SHARE takes gap locks on idx_pharmacy_sale_return_lines_sale_line, and two returns
// must never hold them together (Slice 3 ruling 2).
const LINE_LIMIT = 200;
const PICK_LIMIT = 200;

const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const isoTime = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const likeOf = (q) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const requireConn = (conn, name) => {
  if (!conn) throw new Error(`${name} needs a connection: pass the transaction's (or the pool).`);
};

// ---- the sale a return is made against ----

// The per-sale mutex: locks the sale's own row (primary key, record lock, no gap lock), so two returns, a cancel, an edit or a refund on one
// sale run one after the other. Returns false when the sale is not of this campus (nothing is locked then).
export async function lockSale(conn, saleId, campusId) {
  requireConn(conn, "lockSale");
  const [rows] = await conn.execute("SELECT id FROM pharmacy_sales WHERE id = ? AND campus_id = ? FOR UPDATE", [saleId, campusId]);
  return rows.length === 1;
}

const PARTY_FROM = "LEFT JOIN patients p ON p.id = s.patient_id";
const PARTY_COLUMNS = `p.uhid, COALESCE(p.full_name, s.customer_name) AS party_name`;
const MONEY_COLUMNS = `(SELECT COALESCE(SUM(amount), 0) FROM pharmacy_payments WHERE sale_id = s.id) AS paid_amount,
            (SELECT COALESCE(SUM(amount), 0) FROM pharmacy_refunds WHERE sale_id = s.id) AS refunded_amount`;

const mapSale = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  departmentId: Number(r.department_id),
  saleNo: r.sale_no,
  saleDate: isoDate(r.sale_date),
  saleType: r.sale_type,
  patientId: r.patient_id == null ? null : Number(r.patient_id),
  uhid: r.uhid ?? null,
  partyName: r.party_name ?? "Counter customer",
  status: r.status,
  totalAmount: String(r.total_amount),
  cgstTotal: String(r.cgst_total),
  sgstTotal: String(r.sgst_total),
  paidAmount: String(r.paid_amount),
  refundedAmount: String(r.refunded_amount),
  // The sum of the lines' taxable + CGST + SGST: equal to totalAmount on every sale the return maths can credit (see saleIsReturnable).
  linesTotal: String(r.lines_total ?? r.total_amount),
  createdAt: isoTime(r.created_at),
});

const SALE_FIELDS = `s.id, s.campus_id, s.department_id, s.sale_no, s.sale_date, s.sale_type, s.patient_id, ${PARTY_COLUMNS}, s.status,
            s.total_amount, s.cgst_total, s.sgst_total, s.created_at, ${MONEY_COLUMNS},
            (SELECT COALESCE(SUM(COALESCE(sl.taxable_amount, sl.net_amount) + sl.cgst_amount + sl.sgst_amount), 0) FROM pharmacy_sale_lines sl WHERE sl.sale_id = s.id) AS lines_total`;
const SALE_SELECT = `SELECT ${SALE_FIELDS}
       FROM pharmacy_sales s ${PARTY_FROM}`;
// The picker also needs to know a sale is fully returned (every unit of every line already brought back): shown, not selectable.
const PICK_SELECT = `SELECT ${SALE_FIELDS},
            (SELECT COALESCE(SUM(l.quantity), 0) FROM pharmacy_sale_lines l WHERE l.sale_id = s.id) AS sold_quantity,
            (SELECT COALESCE(SUM(rl.quantity), 0) FROM pharmacy_sale_return_lines rl JOIN pharmacy_sale_returns r ON r.id = rl.return_id WHERE r.sale_id = s.id) AS returned_quantity
       FROM pharmacy_sales s ${PARTY_FROM}`;

// The sale header of this campus with its store (department_id), status, total, paid and refunded (or null). Plain read: the caller holds lockSale.
export async function getSaleForReturn(conn, saleId, campusId) {
  requireConn(conn, "getSaleForReturn");
  const [rows] = await conn.execute(`${SALE_SELECT} WHERE s.id = ? AND s.campus_id = ? LIMIT 1`, [saleId, campusId]);
  return rows[0] ? mapSale(rows[0]) : null;
}

// All lines of a sale in line order with the sold quantity and the GST columns. 0145 backfilled taxable_amount = net_amount (NOT NULL now; the COALESCE
// is only a guard) on a line sold before it: such a line carries no tax, so its credit is the taxable part only. NOTE: the backfilled figure is
// BEFORE the whole-sale discount, so a pre-0145 sale with a bill discount has lines that sum to more than its total (saleIsReturnable refuses it). A PLAIN read: sale lines are never updated.
export async function getSaleLinesForReturn(conn, saleId) {
  requireConn(conn, "getSaleLinesForReturn");
  const [rows] = await conn.execute(
    `SELECT l.id, l.line_no, l.item_id, l.batch_id, l.item_code, l.item_name, l.batch_no, l.expiry_date, l.quantity, l.rate, l.net_amount,
            l.gst_rate, COALESCE(l.taxable_amount, l.net_amount) AS taxable_amount, l.cgst_amount, l.sgst_amount
       FROM pharmacy_sale_lines l
      WHERE l.sale_id = ? ORDER BY l.line_no LIMIT ${LINE_LIMIT}`,
    [saleId],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    lineNo: Number(r.line_no),
    itemId: Number(r.item_id),
    batchId: Number(r.batch_id),
    itemCode: r.item_code,
    itemName: r.item_name,
    batchNo: r.batch_no,
    expiryDate: isoDate(r.expiry_date),
    quantity: Number(r.quantity),
    rate: String(r.rate),
    netAmount: String(r.net_amount),
    gstRate: String(r.gst_rate),
    taxableAmount: String(r.taxable_amount),
    cgstAmount: String(r.cgst_amount),
    sgstAmount: String(r.sgst_amount),
  }));
}

// What earlier returns already took from the lines of a sale, as a LOCKING read (FOR SHARE), inside the return's transaction (`conn` required).
// Map saleLineId -> { quantity, taxable, cgst, sgst } (quantity an integer, money exact DECIMAL text): the `returnedBefore` of
// sale-return-rules. Lines named in `saleLineIds` that have no return yet are present with zeros. Under REPEATABLE READ a plain read could answer
// from a snapshot taken before this transaction waited on lockSale and miss a return committed meanwhile; FOR SHARE reads the latest. It takes gap
// locks: the caller takes the credit note number BEFORE this call (see the lock order above).
export async function sumReturnedBySaleLine(conn, saleId, saleLineIds = []) {
  requireConn(conn, "sumReturnedBySaleLine");
  const sums = new Map(saleLineIds.map((id) => [Number(id), { quantity: 0, taxable: "0.00", cgst: "0.00", sgst: "0.00" }]));
  const [rows] = await conn.execute(
    `SELECT rl.sale_line_id, SUM(rl.quantity) AS quantity, SUM(rl.taxable_amount) AS taxable, SUM(rl.cgst_amount) AS cgst, SUM(rl.sgst_amount) AS sgst
       FROM pharmacy_sale_return_lines rl
       JOIN pharmacy_sale_returns r ON r.id = rl.return_id
      WHERE r.sale_id = ?
      GROUP BY rl.sale_line_id
      FOR SHARE`,
    [saleId],
  );
  for (const r of rows) sums.set(Number(r.sale_line_id), { quantity: Number(r.quantity), taxable: String(r.taxable), cgst: String(r.cgst), sgst: String(r.sgst) });
  return sums;
}

// The exact sum of the line totals (taxable + CGST + SGST, never the rounded document totals) of every return against a sale, as DECIMAL text:
// the `returnsCredited` of refundDue (Ruling 3). A plain read, no lock: the caller holds lockSale.
export async function sumReturnsCreditedForSale(conn, saleId) {
  requireConn(conn, "sumReturnsCreditedForSale");
  const [rows] = await conn.execute(
    `SELECT COALESCE(SUM(rl.line_total), 0) AS credited
       FROM pharmacy_sale_return_lines rl
       JOIN pharmacy_sale_returns r ON r.id = rl.return_id
      WHERE r.sale_id = ?`,
    [saleId],
  );
  return String(rows[0].credited);
}

// How many returns a sale has (0 = none): the guard of cancel and edit. A plain read: the caller holds the sale's lock (lockSale).
export async function countReturnsForSale(conn, saleId) {
  requireConn(conn, "countReturnsForSale");
  const [rows] = await conn.execute("SELECT COUNT(*) AS n FROM pharmacy_sale_returns WHERE sale_id = ?", [saleId]);
  return Number(rows[0].n);
}

// Sales of the last year the return screen can pick, newest first: ACTIVE only, of this campus, from `from` (the service passes today - 365
// days) on, optionally matching q (sale number, UHID, patient or customer name or mobile). Bounded.
export async function listReturnableSales(conn, campusId, { from, q } = {}) {
  requireConn(conn, "listReturnableSales");
  const where = ["s.campus_id = ?", "s.status = 'ACTIVE'", "s.sale_date >= ?"];
  const params = [campusId, from];
  if (q) {
    where.push("(s.sale_no LIKE ? OR p.uhid LIKE ? OR p.full_name LIKE ? OR p.mobile_no LIKE ? OR s.customer_name LIKE ? OR s.customer_mobile LIKE ?)");
    const like = likeOf(q);
    params.push(like, like, like, like, like, like);
  }
  const [rows] = await conn.execute(`${PICK_SELECT} WHERE ${where.join(" AND ")} ORDER BY s.sale_date DESC, s.id DESC LIMIT ${PICK_LIMIT}`, params);
  return rows.map((r) => ({ ...mapSale(r), soldQuantity: Number(r.sold_quantity), returnedQuantity: Number(r.returned_quantity), fullyReturned: Number(r.sold_quantity) > 0 && Number(r.returned_quantity) >= Number(r.sold_quantity) }));
}

// ---- the return ----

const mapReturn = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  departmentId: Number(r.department_id),
  departmentName: r.department_name,
  saleId: Number(r.sale_id),
  saleNo: r.sale_no,
  saleDate: isoDate(r.sale_date),
  patientId: r.patient_id == null ? null : Number(r.patient_id),
  uhid: r.uhid ?? null,
  partyName: r.party_name ?? "Counter customer",
  returnNo: r.return_no,
  returnDate: isoDate(r.return_date),
  reason: r.reason,
  taxableTotal: String(r.taxable_total),
  cgstTotal: String(r.cgst_total),
  sgstTotal: String(r.sgst_total),
  roundOff: String(r.round_off),
  totalAmount: String(r.total_amount),
  requestId: r.request_id ?? null,
  lineCount: Number(r.line_count ?? 0),
  refundedAmount: String(r.refunded_amount ?? "0.00"),
  createdAt: isoTime(r.created_at),
  createdBy: Number(r.created_by),
  createdByName: r.created_by_name ?? null,
});

// The return with its sale (number, date, party), store and creator, and the money given back at the moment of the return ("refund now").
const RETURN_SELECT = `SELECT t.id, t.campus_id, t.department_id, d.name AS department_name, t.sale_id, s.sale_no, s.sale_date, s.patient_id, p.uhid,
            COALESCE(p.full_name, s.customer_name) AS party_name, t.return_no, t.return_date, t.reason, t.taxable_total, t.cgst_total, t.sgst_total,
            t.round_off, t.total_amount, t.request_id, t.created_at, t.created_by, u.display_name AS created_by_name,
            (SELECT COUNT(*) FROM pharmacy_sale_return_lines rl WHERE rl.return_id = t.id) AS line_count,
            (SELECT COALESCE(SUM(f.amount), 0) FROM pharmacy_refunds f WHERE f.return_id = t.id) AS refunded_amount
       FROM pharmacy_sale_returns t
       JOIN pharmacy_sales s ON s.id = t.sale_id
       LEFT JOIN patients p ON p.id = s.patient_id
       JOIN departments d ON d.id = t.department_id
       LEFT JOIN users u ON u.id = t.created_by`;

// Every NOT NULL column of pharmacy_sale_returns is written (0152). total_amount = taxable_total + cgst_total + sgst_total + round_off
// (chk_pharmacy_sale_returns_amounts): the service passes exact figures. department_id is the sale's store (the service copies it).
export async function insertReturn(conn, d) {
  requireConn(conn, "insertReturn");
  const [result] = await conn.execute(
    `INSERT INTO pharmacy_sale_returns (campus_id, department_id, sale_id, return_no, return_date, reason, taxable_total, cgst_total, sgst_total,
            round_off, total_amount, request_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.departmentId, d.saleId, d.returnNo, d.returnDate, d.reason, d.taxableTotal, d.cgstTotal, d.sgstTotal, d.roundOff, d.totalAmount, d.requestId ?? null, d.createdBy],
  );
  return Number(result.insertId);
}

// One batch brought back. line_total = taxable + CGST + SGST (chk_pharmacy_sale_return_lines_amounts); quantity > 0.
export async function insertReturnLine(conn, d) {
  requireConn(conn, "insertReturnLine");
  const [result] = await conn.execute(
    `INSERT INTO pharmacy_sale_return_lines (return_id, line_no, sale_line_id, item_id, batch_id, quantity, taxable_amount, cgst_amount, sgst_amount, line_total)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.returnId, d.lineNo, d.saleLineId, d.itemId, d.batchId, d.quantity, d.taxableAmount, d.cgstAmount, d.sgstAmount, d.lineTotal],
  );
  return Number(result.insertId);
}

// The money given back at the moment of a return ("refund now"): a pharmacy_refunds row linked to the return, the columns of the existing refund
// insert (pharmacyRepository.insertRefund) plus return_id.
export async function insertRefundForReturn(conn, d) {
  requireConn(conn, "insertRefundForReturn");
  const [result] = await conn.execute("INSERT INTO pharmacy_refunds (campus_id, sale_id, return_id, amount, mode, reference, refunded_by) VALUES (?, ?, ?, ?, ?, ?, ?)", [
    d.campusId,
    d.saleId,
    d.returnId,
    d.amount,
    d.mode,
    d.reference ?? null,
    d.refundedBy,
  ]);
  return Number(result.insertId);
}

// The return with its lines (item, batch number and expiry as they were sold, from the sale line's snapshots), or null. Lines in line order.
export async function getReturn(conn, id, campusId) {
  requireConn(conn, "getReturn");
  const [rows] = await conn.execute(`${RETURN_SELECT} WHERE t.id = ? AND t.campus_id = ? LIMIT 1`, [id, campusId]);
  if (!rows[0]) return null;
  const [lines] = await conn.execute(
    `SELECT rl.id, rl.line_no, rl.sale_line_id, sl.line_no AS sale_line_no, rl.item_id, sl.item_code, sl.item_name, rl.batch_id, sl.batch_no, sl.expiry_date,
            sl.quantity AS sold_quantity, sl.gst_rate, rl.quantity, rl.taxable_amount, rl.cgst_amount, rl.sgst_amount, rl.line_total
       FROM pharmacy_sale_return_lines rl
       JOIN pharmacy_sale_lines sl ON sl.id = rl.sale_line_id
      WHERE rl.return_id = ? ORDER BY rl.line_no LIMIT ${LINE_LIMIT}`,
    [id],
  );
  return {
    ...mapReturn(rows[0]),
    lines: lines.map((r) => ({
      id: Number(r.id),
      lineNo: Number(r.line_no),
      saleLineId: Number(r.sale_line_id),
      saleLineNo: Number(r.sale_line_no),
      itemId: Number(r.item_id),
      itemCode: r.item_code,
      itemName: r.item_name,
      batchId: Number(r.batch_id),
      batchNo: r.batch_no,
      expiryDate: isoDate(r.expiry_date),
      soldQuantity: Number(r.sold_quantity),
      gstRate: String(r.gst_rate),
      quantity: Number(r.quantity),
      taxableAmount: String(r.taxable_amount),
      cgstAmount: String(r.cgst_amount),
      sgstAmount: String(r.sgst_amount),
      lineTotal: String(r.line_total),
    })),
  };
}

// The return (header only, no lines) a request key already made, or null: a double click or a replay.
export async function findReturnByRequestId(conn, campusId, requestId) {
  requireConn(conn, "findReturnByRequestId");
  const [rows] = await conn.execute(`${RETURN_SELECT} WHERE t.campus_id = ? AND t.request_id = ? LIMIT 1`, [campusId, requestId]);
  return rows[0] ? mapReturn(rows[0]) : null;
}

// Returns of a date range (return_date, both ends required: the service resolves the defaults), newest first, one page. q matches the return
// number, the sale number, UHID, or the patient's or customer's name. Returns { rows, total }.
export async function listReturns(conn, campusId, { from, to, q, page = 1 }) {
  requireConn(conn, "listReturns");
  const where = ["t.campus_id = ?", "t.return_date BETWEEN ? AND ?"];
  const params = [campusId, from, to];
  if (q) {
    where.push("(t.return_no LIKE ? OR s.sale_no LIKE ? OR p.uhid LIKE ? OR p.full_name LIKE ? OR s.customer_name LIKE ?)");
    const like = likeOf(q);
    params.push(like, like, like, like, like);
  }
  const clause = where.join(" AND ");
  const base = `FROM pharmacy_sale_returns t JOIN pharmacy_sales s ON s.id = t.sale_id LEFT JOIN patients p ON p.id = s.patient_id WHERE ${clause}`;
  const [[count]] = await conn.execute(`SELECT COUNT(*) AS n ${base}`, params);
  const offset = (Math.max(1, Number(page) || 1) - 1) * PAGE_SIZE;
  const [rows] = await conn.execute(`${RETURN_SELECT} WHERE ${clause} ORDER BY t.return_date DESC, t.id DESC LIMIT ${PAGE_SIZE} OFFSET ${offset}`, params);
  return { rows: rows.map(mapReturn), total: Number(count.n) };
}
