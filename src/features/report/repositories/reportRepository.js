import "server-only";
import { db } from "@/lib/db/mysql";
import { CLINIC_UTC_OFFSET } from "@/features/report/rules/report-rules";

// SQL only: read-only aggregates over the clinic's tables (visits, bills, pharmacy sales, payments, refunds, stock). Every report is bounded by a
// date range the service has already limited (at most a year) and by a LIMIT. Money stays text; nothing is ever written here.
const ROW_LIMIT = 2000;
const OFFSET = CLINIC_UTC_OFFSET;
const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const str = (v) => String(v ?? "0");

// A column holding a UTC timestamp, as the clinic's calendar day.
const localDay = (column) => `DATE(CONVERT_TZ(${column}, '+00:00', '${OFFSET}'))`;
// The UTC instants a clinic day range starts and ends at (end exclusive).
const startUtc = "CONVERT_TZ(?, '" + OFFSET + "', '+00:00')";
const endUtc = "CONVERT_TZ(DATE_ADD(?, INTERVAL 1 DAY), '" + OFFSET + "', '+00:00')";

// Money received and refunded per clinic day, source and payment mode. Six tables, one answer.
export async function collectionRows(campusId, from, to, conn = db) {
  const part = (table, column, source, kind) =>
    `SELECT ${localDay(column)} AS day, '${source}' AS source, mode, ${kind === "in" ? "amount" : "0"} AS received, ${kind === "out" ? "amount" : "0"} AS refunded
       FROM ${table} WHERE campus_id = ? AND ${column} >= ${startUtc} AND ${column} < ${endUtc}`;
  const parts = [
    part("visit_payments", "received_at", "CONSULTATION", "in"),
    part("visit_refunds", "refunded_at", "CONSULTATION", "out"),
    part("bill_payments", "received_at", "PROCEDURE", "in"),
    part("bill_refunds", "refunded_at", "PROCEDURE", "out"),
    part("pharmacy_payments", "received_at", "PHARMACY", "in"),
    // Pharmacy sale returns are NOT a further source here: money goes back only through pharmacy_refunds (a "refund now" on a return is a
    // pharmacy_refunds row linked by return_id), so it is counted once already. A credit note not refunded yet moves no cash.
    part("pharmacy_refunds", "refunded_at", "PHARMACY", "out"),
  ];
  const [rows] = await conn.execute(
    `SELECT day, source, mode, SUM(received) AS received, SUM(refunded) AS refunded FROM (${parts.join(" UNION ALL ")}) t GROUP BY day, source, mode ORDER BY day, source, mode LIMIT ${ROW_LIMIT}`,
    Array.from({ length: 6 }, () => [campusId, from, to]).flat(),
  );
  return rows.map((r) => ({ day: isoDate(r.day), source: r.source, mode: r.mode, received: str(r.received), refunded: str(r.refunded) }));
}

// Visits per doctor in a date range (cancelled ones counted apart), with the consultations the doctor completed and the fees charged.
export async function doctorRows(campusId, from, to, conn = db) {
  const [rows] = await conn.execute(
    `SELECT d.id AS doctor_id, d.full_name,
            SUM(v.status <> 'CANCELLED') AS visits,
            SUM(v.status <> 'CANCELLED' AND v.visit_type = 'NEW') AS new_patients,
            SUM(v.status <> 'CANCELLED' AND v.visit_type = 'REVISIT') AS revisits,
            SUM(v.status = 'COMPLETED') AS consulted,
            SUM(v.status = 'CANCELLED') AS cancelled,
            COALESCE(SUM(CASE WHEN v.status <> 'CANCELLED' THEN v.total_amount END), 0) AS fees
       FROM op_visits v JOIN doctors d ON d.id = v.doctor_id
      WHERE v.campus_id = ? AND v.visit_date BETWEEN ? AND ?
      GROUP BY d.id, d.full_name ORDER BY d.full_name LIMIT ${ROW_LIMIT}`,
    [campusId, from, to],
  );
  return rows.map((r) => ({
    doctor: r.full_name,
    visits: Number(r.visits),
    newPatients: Number(r.new_patients),
    revisits: Number(r.revisits),
    consulted: Number(r.consulted),
    cancelled: Number(r.cancelled),
    fees: str(r.fees),
  }));
}

// Procedure billing per procedure (bills that stand). Names are the ones printed on the bills.
export async function procedureRows(campusId, from, to, conn = db) {
  const [rows] = await conn.execute(
    `SELECT l.procedure_id, MAX(l.procedure_name) AS procedure_name, MAX(l.procedure_code) AS procedure_code, MAX(l.group_name) AS group_name, MAX(l.category_name) AS category_name,
            SUM(l.quantity) AS quantity, SUM(l.amount) AS gross, SUM(l.discount_amount) AS discount, SUM(l.net_amount) AS net
       FROM bill_lines l JOIN bills b ON b.id = l.bill_id
      WHERE b.campus_id = ? AND b.status = 'ACTIVE' AND b.bill_date BETWEEN ? AND ?
      GROUP BY l.procedure_id ORDER BY net DESC LIMIT ${ROW_LIMIT}`,
    [campusId, from, to],
  );
  return rows.map((r) => ({ procedure: `${r.procedure_name} (${r.procedure_code})`, category: `${r.group_name} / ${r.category_name}`, quantity: Number(r.quantity), gross: str(r.gross), discount: str(r.discount), net: str(r.net) }));
}

// Bills of a range that were cancelled, and the whole-bill discounts given: the figures a procedure report is read against.
export async function procedureSummary(campusId, from, to, conn = db) {
  const [rows] = await conn.execute(
    `SELECT SUM(status = 'ACTIVE') AS bills, SUM(status = 'CANCELLED') AS cancelled,
            COALESCE(SUM(CASE WHEN status = 'ACTIVE' THEN total_amount END), 0) AS total,
            COALESCE(SUM(CASE WHEN status = 'ACTIVE' THEN bill_discount_amount END), 0) AS bill_discount
       FROM bills WHERE campus_id = ? AND bill_date BETWEEN ? AND ?`,
    [campusId, from, to],
  );
  const r = rows[0];
  return { count: Number(r.bills ?? 0), cancelled: Number(r.cancelled ?? 0), total: str(r.total), billDiscount: str(r.bill_discount) };
}

export async function pharmacyRows(campusId, from, to, conn = db) {
  const [rows] = await conn.execute(
    `SELECT l.item_id, MAX(l.item_name) AS item_name, MAX(l.item_code) AS item_code, COALESCE(MAX(c.name), '') AS category_name,
            SUM(l.quantity) AS quantity, SUM(l.amount) AS gross, SUM(l.discount_amount) AS discount, SUM(l.net_amount) AS net
       FROM pharmacy_sale_lines l
       JOIN pharmacy_sales s ON s.id = l.sale_id
       JOIN items i ON i.id = l.item_id
       LEFT JOIN item_categories c ON c.id = i.category_id
      WHERE s.campus_id = ? AND s.status = 'ACTIVE' AND s.sale_date BETWEEN ? AND ?
      GROUP BY l.item_id ORDER BY net DESC LIMIT ${ROW_LIMIT}`,
    [campusId, from, to],
  );
  return rows.map((r) => ({ itemId: Number(r.item_id), item: `${r.item_name} (${r.item_code})`, category: r.category_name, quantity: Number(r.quantity), gross: str(r.gross), discount: str(r.discount), net: str(r.net) }));
}

// What went back in the range, per medicine, on the report's own basis (quantity, amount, line discount, net before any whole-sale discount): a
// return line is its share of the sale line it returns (quantity returned / quantity sold). Returns belong to the RETURN date, so a return in this
// range of a sale from an earlier range is netted here. A whole line returned in one go equals the line to the paisa.
export async function pharmacyReturnRows(campusId, from, to, conn = db) {
  const [rows] = await conn.execute(
    `SELECT l.item_id, MAX(l.item_name) AS item_name, MAX(l.item_code) AS item_code, COALESCE(MAX(c.name), '') AS category_name,
            SUM(rl.quantity) AS quantity,
            SUM(ROUND(rl.quantity * l.amount / l.quantity, 2)) AS gross,
            SUM(ROUND(rl.quantity * l.discount_amount / l.quantity, 2)) AS discount,
            SUM(ROUND(rl.quantity * l.net_amount / l.quantity, 2)) AS net
       FROM pharmacy_sale_return_lines rl
       JOIN pharmacy_sale_returns r ON r.id = rl.return_id
       JOIN pharmacy_sale_lines l ON l.id = rl.sale_line_id
       JOIN pharmacy_sales s ON s.id = l.sale_id
       JOIN items i ON i.id = l.item_id
       LEFT JOIN item_categories c ON c.id = i.category_id
      WHERE r.campus_id = ? AND s.status = 'ACTIVE' AND r.return_date BETWEEN ? AND ?
      GROUP BY l.item_id LIMIT ${ROW_LIMIT}`,
    [campusId, from, to],
  );
  return rows.map((r) => ({ itemId: Number(r.item_id), item: `${r.item_name} (${r.item_code})`, category: r.category_name, quantity: Number(r.quantity), gross: str(r.gross), discount: str(r.discount), net: str(r.net) }));
}

// Sale documents of the range, plus the credit given back by sale returns dated in the range: the EXACT sum of the return lines (taxable + GST),
// never the rounded credit-note totals, the same figure the pharmacy screens use for what is still owed.
export async function pharmacySummary(campusId, from, to, conn = db) {
  const [rows] = await conn.execute(
    `SELECT SUM(status = 'ACTIVE') AS sales, SUM(status = 'CANCELLED') AS cancelled,
            COALESCE(SUM(CASE WHEN status = 'ACTIVE' THEN total_amount END), 0) AS total,
            COALESCE(SUM(CASE WHEN status = 'ACTIVE' THEN bill_discount_amount END), 0) AS bill_discount
       FROM pharmacy_sales WHERE campus_id = ? AND sale_date BETWEEN ? AND ?`,
    [campusId, from, to],
  );
  const [[ret]] = await conn.execute(
    `SELECT COALESCE(SUM(rl.line_total), 0) AS returned, COUNT(DISTINCT r.id) AS returns_count
       FROM pharmacy_sale_returns r
       JOIN pharmacy_sale_return_lines rl ON rl.return_id = r.id
       JOIN pharmacy_sales s ON s.id = r.sale_id
      WHERE r.campus_id = ? AND s.status = 'ACTIVE' AND r.return_date BETWEEN ? AND ?`,
    [campusId, from, to],
  );
  const r = rows[0];
  return { count: Number(r.sales ?? 0), cancelled: Number(r.cancelled ?? 0), total: str(r.total), billDiscount: str(r.bill_discount), returned: str(ret.returned), returnsCount: Number(ret.returns_count ?? 0) };
}

// Documents with money still to be paid, oldest first, for a date range: consultation visits, procedure bills and pharmacy sales (cancelled
// ones never). One list per kind, each bounded.
export async function outstandingRows(campusId, from, to, conn = db) {
  const [visits] = await conn.execute(
    `SELECT * FROM (
       SELECT 'Consultation' AS type, v.visit_no AS number, v.visit_date AS day, p.uhid, p.full_name AS party, v.total_amount AS total,
              COALESCE((SELECT SUM(x.amount) FROM visit_payments x WHERE x.visit_id = v.id), 0) AS paid
         FROM op_visits v JOIN patients p ON p.id = v.patient_id
        WHERE v.campus_id = ? AND v.status <> 'CANCELLED' AND v.visit_date BETWEEN ? AND ?) t
      WHERE total > paid ORDER BY day, number LIMIT ${ROW_LIMIT}`,
    [campusId, from, to],
  );
  const [bills] = await conn.execute(
    `SELECT * FROM (
       SELECT 'Procedure bill' AS type, b.bill_no AS number, b.bill_date AS day, p.uhid, COALESCE(p.full_name, b.walk_in_name) AS party, b.total_amount AS total,
              COALESCE((SELECT SUM(x.amount) FROM bill_payments x WHERE x.bill_id = b.id), 0) AS paid
         FROM bills b LEFT JOIN patients p ON p.id = b.patient_id
        WHERE b.campus_id = ? AND b.status = 'ACTIVE' AND b.bill_date BETWEEN ? AND ?) t
      WHERE total > paid ORDER BY day, number LIMIT ${ROW_LIMIT}`,
    [campusId, from, to],
  );
  const [sales] = await conn.execute(
    `SELECT * FROM (
       SELECT 'Pharmacy sale' AS type, s.sale_no AS number, s.sale_date AS day, p.uhid, COALESCE(p.full_name, s.customer_name) AS party,
              s.total_amount - COALESCE((SELECT SUM(rl.line_total) FROM pharmacy_sale_returns r JOIN pharmacy_sale_return_lines rl ON rl.return_id = r.id WHERE r.sale_id = s.id), 0) AS total,
              COALESCE((SELECT SUM(x.amount) FROM pharmacy_payments x WHERE x.sale_id = s.id), 0) AS paid
         FROM pharmacy_sales s LEFT JOIN patients p ON p.id = s.patient_id
        WHERE s.campus_id = ? AND s.status = 'ACTIVE' AND s.sale_date BETWEEN ? AND ?) t
      WHERE total > paid ORDER BY day, number LIMIT ${ROW_LIMIT}`,
    [campusId, from, to],
  );
  const map = (r) => ({ type: r.type, number: r.number, day: isoDate(r.day), party: r.party ? (r.uhid ? `${r.party} (${r.uhid})` : r.party) : "Counter customer", total: str(r.total), paid: str(r.paid) });
  return [...visits, ...bills, ...sales].map(map);
}

// Today's counts for the dashboard: visits by state and the documents of the day. One round trip each, all bounded to one day.
export async function todayCounts(campusId, today, conn = db) {
  const [[visits]] = await conn.execute(
    `SELECT SUM(status <> 'CANCELLED') AS visits, SUM(status = 'COMPLETED') AS completed, SUM(status = 'BOOKED') AS waiting FROM op_visits WHERE campus_id = ? AND visit_date = ?`,
    [campusId, today],
  );
  const [[inProgress]] = await conn.execute(
    `SELECT COUNT(*) AS n FROM consultations c JOIN op_visits v ON v.id = c.visit_id WHERE c.campus_id = ? AND v.visit_date = ? AND c.status = 'IN_PROGRESS'`,
    [campusId, today],
  );
  return {
    visits: Number(visits.visits ?? 0),
    completed: Number(visits.completed ?? 0),
    waiting: Number(visits.waiting ?? 0),
    inProgress: Number(inProgress.n ?? 0),
  };
}
