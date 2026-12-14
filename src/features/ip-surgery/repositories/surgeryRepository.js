import "server-only";
import { db } from "@/lib/db/mysql";
import { SURGERY_CHARGES } from "@/features/ip-surgery/constants/surgery-constants";

// SQL only. The surgery master.
const COLUMNS = "id, campus_id, code, name, theatre_charge, surgeon_fee, anaesthesia_fee, operation_charge, is_active";
const map = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  code: r.code,
  name: r.name,
  ...Object.fromEntries(SURGERY_CHARGES.map((c) => [c.key, String(r[c.column])])),
  isActive: Boolean(Number(r.is_active)),
});
const values = (d) => SURGERY_CHARGES.map((c) => d[c.key]);

export async function listSurgeries(campusId, { activeOnly = false } = {}, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM ip_surgeries WHERE campus_id = ? ${activeOnly ? "AND is_active = 1" : ""} ORDER BY name LIMIT 500`, [campusId]);
  return rows.map(map);
}

export async function getSurgery(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM ip_surgeries WHERE id = ? LIMIT 1`, [id]);
  return rows[0] ? map(rows[0]) : null;
}

export async function setSurgeryActive(id, { isActive, updatedBy }, conn = db) {
  await conn.execute("UPDATE ip_surgeries SET is_active = ?, updated_by = ? WHERE id = ?", [isActive ? 1 : 0, updatedBy, id]);
}

export async function insertSurgery(d, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO ip_surgeries (campus_id, code, name, theatre_charge, surgeon_fee, anaesthesia_fee, operation_charge, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [d.campusId, d.code, d.name, ...values(d), d.isActive ? 1 : 0, d.createdBy],
  );
  return Number(result.insertId);
}

export async function updateSurgery(id, d, conn = db) {
  await conn.execute(
    "UPDATE ip_surgeries SET name = ?, theatre_charge = ?, surgeon_fee = ?, anaesthesia_fee = ?, operation_charge = ?, is_active = ?, updated_by = ? WHERE id = ?",
    [d.name, ...values(d), d.isActive ? 1 : 0, d.updatedBy, id],
  );
}
