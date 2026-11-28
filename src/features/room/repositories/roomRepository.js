import "server-only";
import { db } from "@/lib/db/mysql";

const LIST_LIMIT = 1000; // bounded list (rule 16)

const COLUMNS = "a.id, a.floor_id, p.campus_id, CONCAT(p.name, ' · ', f.name) AS parent_name, a.code, a.name, a.is_active";
const FROM = "FROM rooms a JOIN floors f ON f.id = a.floor_id JOIN buildings p ON p.id = f.building_id";
const CAMPUS = "p.campus_id";

// The list is always limited to one campus (the actor's).
export async function listRooms(campusId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE ${CAMPUS} = ? ORDER BY p.name, f.level_number, a.name LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows;
}

export async function getRoom(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE a.id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

// A name is unique within its floor.
export async function findByName(floorId, name, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM rooms WHERE floor_id = ? AND name = ? LIMIT 1", [floorId, name]);
  return rows[0] ?? null;
}

export async function insertRoom(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO rooms (floor_id, code, name, created_by) VALUES (?, ?, ?, ?)", [
    d.parentId,
    d.code,
    d.name,
    d.createdBy,
  ]);
  return result.insertId;
}

export async function updateRoom(id, d, conn = db) {
  await conn.execute("UPDATE rooms SET name = ?, is_active = ?, updated_by = ? WHERE id = ?", [d.name, d.isActive ? 1 : 0, d.updatedBy, id]);
}

// The floor a new room goes into (with its campus, and whether it is still usable).
export async function getFloor(id, conn = db) {
  const [rows] = await conn.execute("SELECT f.id, b.campus_id, f.code, f.name, (f.is_active AND b.is_active) AS is_active FROM floors f JOIN buildings b ON b.id = f.building_id WHERE f.id = ? LIMIT 1", [id]);
  return rows[0] ?? null;
}

// The active floors of the campus, for the form's choice list.
export async function listFloors(campusId, conn = db) {
  const [rows] = await conn.execute("SELECT f.id, CONCAT(b.name, ' · ', f.name) AS name FROM floors f JOIN buildings b ON b.id = f.building_id WHERE b.campus_id = ? AND f.is_active = 1 AND b.is_active = 1 ORDER BY b.name, f.level_number", [campusId]);
  return rows;
}

