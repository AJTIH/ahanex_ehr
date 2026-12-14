import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only: the GST rates master (gst_rates). A campus has a handful of rows, so the list is small; it is still bounded (rule 16).
const LIST_LIMIT = 200;

const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

const mapRate = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  rate: String(r.rate),
  effectiveFrom: isoDate(r.effective_from),
  effectiveTo: isoDate(r.effective_to),
  isActive: Boolean(Number(r.is_active)),
});

const COLUMNS = "id, campus_id, rate, effective_from, effective_to, is_active";

export async function listRates(campusId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM gst_rates WHERE campus_id = ? ORDER BY rate LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows.map(mapRate);
}

export async function getRate(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM gst_rates WHERE id = ? LIMIT 1`, [id]);
  return rows[0] ? mapRate(rows[0]) : null;
}

export async function findRate(campusId, rate, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM gst_rates WHERE campus_id = ? AND rate = ? LIMIT 1", [campusId, rate]);
  return rows[0] ? Number(rows[0].id) : null;
}

export async function insertRate(d, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO gst_rates (campus_id, rate, effective_from, effective_to, created_by) VALUES (?, ?, ?, ?, ?)",
    [d.campusId, d.rate, d.effectiveFrom, d.effectiveTo ?? null, d.createdBy],
  );
  return result.insertId;
}

// The rate itself never changes (batches and sales keep the number); only its window and the active flag do.
export async function updateRate(id, d, conn = db) {
  await conn.execute("UPDATE gst_rates SET effective_from = ?, effective_to = ?, is_active = ?, updated_by = ? WHERE id = ?", [
    d.effectiveFrom,
    d.effectiveTo ?? null,
    d.isActive ? 1 : 0,
    d.updatedBy,
    id,
  ]);
}
