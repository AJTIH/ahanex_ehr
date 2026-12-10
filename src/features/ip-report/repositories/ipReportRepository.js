import "server-only";
import { db } from "@/lib/db/mysql";
import { CLINIC_UTC_OFFSET } from "@/features/report/rules/report-rules";

// SQL only: read-only aggregates over the IP tables. Every report is bounded by a date range the service has already limited (at most a year) and by a LIMIT.
// Money stays text; nothing is ever written here.
const ROW_LIMIT = 2000;
const OFFSET = CLINIC_UTC_OFFSET;
const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const str = (v) => String(v ?? "0");
const localDay = (column) => `DATE(CONVERT_TZ(${column}, '+00:00', '${OFFSET}'))`;
const startUtc = `CONVERT_TZ(?, '${OFFSET}', '+00:00')`;
const endUtc = `CONVERT_TZ(DATE_ADD(?, INTERVAL 1 DAY), '${OFFSET}', '+00:00')`;
const inRange = (column) => `${column} >= ${startUtc} AND ${column} < ${endUtc}`;

// Beds in service by room type and status, as they are now.
export async function bedRows(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT t.name AS category, COUNT(*) AS beds, SUM(b.status = 'OCCUPIED') AS occupied, SUM(b.status = 'AVAILABLE') AS available, SUM(b.status = 'RESERVED') AS reserved,
            SUM(b.status = 'CLEANING') AS cleaning, SUM(b.status IN ('MAINTENANCE', 'BLOCKED')) AS out_of_service
       FROM beds b JOIN room_types t ON t.id = b.room_type_id WHERE b.campus_id = ? AND b.is_active = 1 GROUP BY t.id, t.name ORDER BY t.name LIMIT 50`,
    [campusId],
  );
  return rows.map((r) => ({ category: r.category, beds: Number(r.beds), occupied: Number(r.occupied), available: Number(r.available), reserved: Number(r.reserved), cleaning: Number(r.cleaning), outOfService: Number(r.out_of_service) }));
}

export async function activeBedCount(campusId, conn = db) {
  const [[row]] = await conn.execute("SELECT COUNT(*) AS n FROM beds WHERE campus_id = ? AND is_active = 1", [campusId]);
  return Number(row.n);
}

// One row per day of the range: admissions that day, discharges that day, and the patients in a bed when the day ended.
export async function censusRows(campusId, from, to, conn = db) {
  const dayEnd = `CONVERT_TZ(DATE_ADD(days.d, INTERVAL 1 DAY), '${OFFSET}', '+00:00')`;
  const [rows] = await conn.execute(
    `WITH RECURSIVE days AS (SELECT CAST(? AS DATE) AS d UNION ALL SELECT d + INTERVAL 1 DAY FROM days WHERE d < CAST(? AS DATE))
     SELECT days.d AS day,
            (SELECT COUNT(*) FROM ip_admissions a WHERE a.campus_id = ? AND a.status <> 'CANCELLED' AND ${localDay("a.admitted_at")} = days.d) AS admissions,
            (SELECT COUNT(*) FROM ip_admissions a WHERE a.campus_id = ? AND a.status = 'DISCHARGED' AND ${localDay("a.discharged_at")} = days.d) AS discharges,
            (SELECT COUNT(*) FROM bed_allocations al JOIN ip_admissions a ON a.id = al.admission_id
              WHERE al.campus_id = ? AND a.status <> 'CANCELLED' AND al.allocated_at < ${dayEnd} AND (al.released_at IS NULL OR al.released_at >= ${dayEnd})) AS in_bed
       FROM days ORDER BY days.d LIMIT 400`,
    [from, to, campusId, campusId, campusId],
  );
  return rows.map((r) => ({ day: isoDate(r.day), admissions: Number(r.admissions), discharges: Number(r.discharges), inBed: Number(r.in_bed) }));
}

// What was charged to inpatients in the range, by category. Four sources, one answer: room rent by its charge day, services by when they were performed, medicines
// by when they were issued (less what was returned), investigations by when the sample was collected.
export async function revenueRows(campusId, from, to, conn = db) {
  const [rows] = await conn.execute(
    `SELECT category, COUNT(*) AS line_count, SUM(gross) AS gross, SUM(discount) AS discount, SUM(net) AS net FROM (
       SELECT 'Room rent' AS category, amount AS gross, discount_amount AS discount, net_amount AS net FROM ip_room_charges WHERE campus_id = ? AND status = 'ACTIVE' AND charge_date BETWEEN ? AND ?
       UNION ALL
       SELECT group_name, amount, discount_amount, net_amount FROM ip_service_entries WHERE campus_id = ? AND status = 'ACTIVE' AND ${inRange("performed_at")}
       UNION ALL
       SELECT 'Pharmacy', (quantity - returned_qty) * rate, 0, (quantity - returned_qty) * rate FROM ip_medicine_issues WHERE campus_id = ? AND ${inRange("issued_at")}
       UNION ALL
       SELECT group_name, rate, 0, rate FROM ip_investigation_orders WHERE campus_id = ? AND status IN ('COLLECTED', 'RESULTED', 'APPROVED') AND ${inRange("collected_at")}
     ) t GROUP BY category ORDER BY category LIMIT ${ROW_LIMIT}`,
    [campusId, from, to, campusId, from, to, campusId, from, to, campusId, from, to],
  );
  return rows.map((r) => ({ category: r.category, lines: Number(r.line_count), gross: str(r.gross), discount: str(r.discount), net: str(r.net) }));
}

// Money on the patients' ledgers in the range, by kind of entry (cancelled ones left out).
export async function ledgerTotals(campusId, from, to, conn = db) {
  const [rows] = await conn.execute(`SELECT entry_type, SUM(amount) AS total FROM ip_account_entries WHERE campus_id = ? AND status = 'ACTIVE' AND ${inRange("created_at")} GROUP BY entry_type LIMIT 20`, [campusId, from, to]);
  return Object.fromEntries(rows.map((r) => [r.entry_type, str(r.total)]));
}

export async function admissionsByDepartment(campusId, from, to, conn = db) {
  const [rows] = await conn.execute(
    `SELECT dp.name AS department, COUNT(*) AS n FROM ip_admissions a JOIN departments dp ON dp.id = a.department_id
      WHERE a.campus_id = ? AND a.status <> 'CANCELLED' AND ${inRange("a.admitted_at")} GROUP BY dp.id, dp.name LIMIT 300`,
    [campusId, from, to],
  );
  return rows.map((r) => ({ department: r.department, count: Number(r.n) }));
}

export async function dischargesByDepartment(campusId, from, to, conn = db) {
  const [rows] = await conn.execute(
    `SELECT dp.name AS department, COUNT(*) AS n, SUM(a.discharge_type = 'DEATH') AS deaths, SUM(a.discharge_type IN ('LAMA', 'ABSCONDED')) AS left_early,
            SUM(TIMESTAMPDIFF(MINUTE, a.admitted_at, a.discharged_at)) AS minutes
       FROM ip_admissions a JOIN departments dp ON dp.id = a.department_id
      WHERE a.campus_id = ? AND a.status = 'DISCHARGED' AND ${inRange("a.discharged_at")} GROUP BY dp.id, dp.name LIMIT 300`,
    [campusId, from, to],
  );
  return rows.map((r) => ({ department: r.department, count: Number(r.n), deaths: Number(r.deaths), leftEarly: Number(r.left_early), minutes: Number(r.minutes) }));
}

// The patients in the beds now, for the index page.
export async function standingCount(campusId, conn = db) {
  const [[row]] = await conn.execute("SELECT COUNT(*) AS n FROM ip_admissions WHERE campus_id = ? AND status = 'ADMITTED'", [campusId]);
  return Number(row.n);
}
