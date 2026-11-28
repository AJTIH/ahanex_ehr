import "server-only";
import { db } from "@/lib/db/mysql";

const LIST_LIMIT = 1000; // bounded list (rule 16)

const COLUMNS = "a.id, a.building_id, p.campus_id, p.name AS parent_name, a.code, a.name, a.level_number, a.is_active";
const FROM = "FROM floors a JOIN buildings p ON p.id = a.building_id";
const CAMPUS = "p.campus_id";

// The list is always limited to one campus (the actor's).
export async function listFloors(campusId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE ${CAMPUS} = ? ORDER BY p.name, a.level_number, a.name LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows;
}

export async function getFloor(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE a.id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

// A name is unique within its building.
export async function findByName(buildingId, name, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM floors WHERE building_id = ? AND name = ? LIMIT 1", [buildingId, name]);
  return rows[0] ?? null;
}

export async function insertFloor(d, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO floors (building_id, code, name, level_number, created_by) VALUES (?, ?, ?, ?, ?)",
    [d.parentId, d.code, d.name, d.levelNumber, d.createdBy],
  );
  return result.insertId;
}

export async function updateFloor(id, d, conn = db) {
  await conn.execute("UPDATE floors SET name = ?, level_number = ?, is_active = ?, updated_by = ? WHERE id = ?", [
    d.name,
    d.levelNumber,
    d.isActive ? 1 : 0,
    d.updatedBy,
    id,
  ]);
}

// The building a new floor goes into (with its campus, and whether it is still usable).
export async function getBuilding(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, code, name, is_active FROM buildings WHERE id = ? LIMIT 1", [id]);
  return rows[0] ?? null;
}

// The active buildings of the campus, for the form's choice list.
export async function listBuildings(campusId, conn = db) {
  const [rows] = await conn.execute("SELECT id, name FROM buildings WHERE campus_id = ? AND is_active = 1 ORDER BY name", [campusId]);
  return rows;
}

// How many active rooms still depend on this floor: used to refuse deactivating it while it is in use.
export async function countActiveChildren(id, conn = db) {
  const [[row]] = await conn.execute("SELECT COUNT(*) AS n FROM rooms WHERE floor_id = ? AND is_active = 1", [id]);
  return Number(row.n);
}
