import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. Room types are a master (deactivated, never deleted); their rates are append-only: a new rate is a new row from a date.
// Lists are bounded (rule 16).
const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const flag = (v) => Boolean(Number(v));

const map = (r) => ({ id: Number(r.id), campusId: Number(r.campus_id), code: r.code, name: r.name, shortName: r.short_name, isIcu: flag(r.is_icu), isActive: flag(r.is_active) });

export async function listRoomTypes(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT t.id, t.campus_id, t.code, t.name, t.short_name, t.is_icu, t.is_active,
            (SELECT COUNT(*) FROM beds b WHERE b.room_type_id = t.id AND b.is_active = 1) AS bed_count
       FROM room_types t WHERE t.campus_id = ? ORDER BY t.is_active DESC, t.name LIMIT 500`,
    [campusId],
  );
  return rows.map((r) => ({ ...map(r), bedCount: Number(r.bed_count) }));
}

// The active room types: [{ id, code, name, shortName, isIcu }].
export async function listActive(campusId, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, code, name, short_name, is_icu, is_active FROM room_types WHERE campus_id = ? AND is_active = 1 ORDER BY name LIMIT 500", [campusId]);
  return rows.map(map);
}

export async function getRoomType(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, code, name, short_name, is_icu, is_active FROM room_types WHERE id = ? LIMIT 1", [id]);
  return rows[0] ? map(rows[0]) : null;
}

export async function lockRoomType(id, conn) {
  const [rows] = await conn.execute("SELECT id, campus_id, code, name, short_name, is_icu, is_active FROM room_types WHERE id = ? LIMIT 1 FOR UPDATE", [id]);
  return rows[0] ? map(rows[0]) : null;
}

export async function insertRoomType(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO room_types (campus_id, code, name, short_name, is_icu, created_by) VALUES (?, ?, ?, ?, ?, ?)", [d.campusId, d.code, d.name, d.shortName, d.isIcu ? 1 : 0, d.createdBy]);
  return Number(result.insertId);
}

export async function updateRoomType(id, d, conn = db) {
  await conn.execute("UPDATE room_types SET name = ?, short_name = ?, is_icu = ?, is_active = ?, updated_by = ? WHERE id = ?", [d.name, d.shortName, d.isIcu ? 1 : 0, d.isActive ? 1 : 0, d.updatedBy, id]);
}

export async function countActiveBeds(roomTypeId, conn = db) {
  const [[row]] = await conn.execute("SELECT COUNT(*) AS n FROM beds WHERE room_type_id = ? AND is_active = 1", [roomTypeId]);
  return Number(row.n);
}

// The room-rent head of the campus (null when the campus has no setting).
export async function getRoomRentCategoryId(campusId, conn = db) {
  const [rows] = await conn.execute("SELECT room_rent_category_id FROM room_rent_settings WHERE campus_id = ? LIMIT 1", [campusId]);
  return rows[0]?.room_rent_category_id == null ? null : Number(rows[0].room_rent_category_id);
}

// The active procedure categories of the campus, for the head picker: [{ id, name, groupName }].
export async function listCategories(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT c.id, c.name, g.name AS group_name FROM procedure_categories c JOIN procedure_groups g ON g.id = c.group_id
      WHERE c.campus_id = ? AND c.is_active = 1 ORDER BY g.name, c.name LIMIT 500`,
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), name: r.name, groupName: r.group_name }));
}

// Which of the ids are active categories of the campus.
export async function activeCategoryIds(campusId, ids, conn = db) {
  if (ids.length === 0) return [];
  const [rows] = await conn.query("SELECT id FROM procedure_categories WHERE campus_id = ? AND is_active = 1 AND id IN (?)", [campusId, ids]);
  return rows.map((r) => Number(r.id));
}

// The room type's own rates (all payers' base rows are ALL, whole type): newest first. [{ id, categoryId, categoryName, dayRate, hourlyRate, effectiveFrom }]
export async function listBaseRates(roomTypeId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT r.id, r.procedure_category_id, c.name AS category_name, r.day_rate, r.hourly_rate, r.effective_from
       FROM room_type_rates r JOIN procedure_categories c ON c.id = r.procedure_category_id
      WHERE r.room_type_id = ? AND r.payer = 'ALL' AND r.bed_id IS NULL
      ORDER BY r.effective_from DESC, r.id DESC LIMIT 500`,
    [roomTypeId],
  );
  return rows.map((r) => ({ id: Number(r.id), categoryId: Number(r.procedure_category_id), categoryName: r.category_name, dayRate: String(r.day_rate), hourlyRate: String(r.hourly_rate), effectiveFrom: isoDate(r.effective_from) }));
}

export async function insertRate(d, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO room_type_rates (campus_id, room_type_id, procedure_category_id, bed_id, payer, day_rate, hourly_rate, effective_from, created_by) VALUES (?, ?, ?, NULL, 'ALL', ?, ?, ?, ?)",
    [d.campusId, d.roomTypeId, d.categoryId, d.dayRate, d.hourlyRate, d.effectiveFrom, d.createdBy],
  );
  return Number(result.insertId);
}
