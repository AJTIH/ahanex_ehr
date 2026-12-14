import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. A station is never deleted (switch it off); its rooms are replaced as a set, always together with an audit row written by the service.
// The location tree (buildings, floors, rooms) and departments belong to other modules; they are only read here. Lists are bounded (rule 16).
const LIST_LIMIT = 500;

const num = (v) => (v == null ? null : Number(v));

const mapStation = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  code: r.code,
  name: r.name,
  departmentId: Number(r.department_id),
  departmentName: r.department_name,
  isStore: Boolean(Number(r.is_store)),
  isActive: Boolean(Number(r.is_active)),
});

const STATION_SELECT = `SELECT s.id, s.campus_id, s.code, s.name, s.department_id, s.is_active, d.name AS department_name, d.is_store
  FROM ip_nursing_stations s JOIN departments d ON d.id = s.department_id`;

// Every station of the campus with its rooms (where each room is), in code order.
export async function listStations(campusId, conn = db) {
  const [rows] = await conn.execute(`${STATION_SELECT} WHERE s.campus_id = ? ORDER BY s.code LIMIT ${LIST_LIMIT}`, [campusId]);
  const [roomRows] = await conn.execute(
    `SELECT sr.station_id, r.id AS room_id, r.name AS room_name, f.name AS floor_name, bl.name AS building_name
       FROM ip_nursing_station_rooms sr
       JOIN ip_nursing_stations s ON s.id = sr.station_id
       JOIN rooms r ON r.id = sr.room_id JOIN floors f ON f.id = r.floor_id JOIN buildings bl ON bl.id = f.building_id
      WHERE s.campus_id = ? ORDER BY bl.name, f.level_number, r.name LIMIT 2000`,
    [campusId],
  );
  const byStation = new Map();
  for (const r of roomRows) {
    const list = byStation.get(Number(r.station_id)) ?? [];
    list.push({ roomId: Number(r.room_id), roomName: r.room_name, floorName: r.floor_name, buildingName: r.building_name });
    byStation.set(Number(r.station_id), list);
  }
  return rows.map((r) => ({ ...mapStation(r), rooms: byStation.get(Number(r.id)) ?? [] }));
}

export async function getStation(id, conn = db) {
  const [rows] = await conn.execute(`${STATION_SELECT} WHERE s.id = ? LIMIT 1`, [id]);
  return rows[0] ? mapStation(rows[0]) : null;
}

// The station locked for the rest of the transaction (two edits of one station queue up here).
export async function lockStation(id, conn = db) {
  await conn.execute("SELECT id FROM ip_nursing_stations WHERE id = ? FOR UPDATE", [id]);
  return getStation(id, conn);
}

export async function insertStation(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO ip_nursing_stations (campus_id, code, name, department_id, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?)", [d.campusId, d.code, d.name, d.departmentId, d.isActive ? 1 : 0, d.createdBy]);
  return Number(result.insertId);
}

export async function updateStation(id, d, conn = db) {
  await conn.execute("UPDATE ip_nursing_stations SET name = ?, department_id = ?, is_active = ?, updated_by = ? WHERE id = ?", [d.name, d.departmentId, d.isActive ? 1 : 0, d.updatedBy, id]);
}

export async function listStationRoomIds(stationId, conn = db) {
  const [rows] = await conn.execute("SELECT room_id FROM ip_nursing_station_rooms WHERE station_id = ? ORDER BY room_id", [stationId]);
  return rows.map((r) => Number(r.room_id));
}

// Makes the station's rooms exactly `roomIds`. Run inside the caller's transaction.
export async function replaceRooms(stationId, roomIds, userId, conn = db) {
  await conn.execute("DELETE FROM ip_nursing_station_rooms WHERE station_id = ?", [stationId]);
  for (const roomId of roomIds) await conn.execute("INSERT INTO ip_nursing_station_rooms (station_id, room_id, created_by) VALUES (?, ?, ?)", [stationId, roomId, userId]);
}

// Which of these rooms already belong to a station other than `exceptStationId`: [{ roomId, roomName, stationName }].
export async function roomsTakenElsewhere(roomIds, exceptStationId, conn = db) {
  if (roomIds.length === 0) return [];
  const [rows] = await conn.execute(
    `SELECT sr.room_id, r.name AS room_name, s.name AS station_name
       FROM ip_nursing_station_rooms sr JOIN ip_nursing_stations s ON s.id = sr.station_id JOIN rooms r ON r.id = sr.room_id
      WHERE sr.room_id IN (${roomIds.map(() => "?").join(",")}) AND sr.station_id <> ?`,
    [...roomIds, exceptStationId ?? 0],
  );
  return rows.map((r) => ({ roomId: Number(r.room_id), roomName: r.room_name, stationName: r.station_name }));
}

// Which of these rooms are active rooms of the campus (the ids that qualify).
export async function activeRoomIdsOfCampus(campusId, roomIds, conn = db) {
  if (roomIds.length === 0) return [];
  const [rows] = await conn.execute(
    `SELECT r.id FROM rooms r JOIN floors f ON f.id = r.floor_id JOIN buildings bl ON bl.id = f.building_id
      WHERE r.id IN (${roomIds.map(() => "?").join(",")}) AND bl.campus_id = ? AND bl.is_active = 1 AND f.is_active = 1 AND r.is_active = 1`,
    [...roomIds, campusId],
  );
  return rows.map((r) => Number(r.id));
}

// Active departments of the campus for the department choice: [{ id, name, isStore }].
export async function listDepartments(campusId, conn = db) {
  const [rows] = await conn.execute("SELECT d.id, d.name, d.is_store FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE o.campus_id = ? AND d.is_active = 1 ORDER BY d.name LIMIT 500", [campusId]);
  return rows.map((r) => ({ id: Number(r.id), name: r.name, isStore: Boolean(Number(r.is_store)) }));
}

export async function getDepartmentOfCampus(campusId, departmentId, conn = db) {
  const [rows] = await conn.execute("SELECT d.id FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE d.id = ? AND o.campus_id = ? AND d.is_active = 1 LIMIT 1", [departmentId, campusId]);
  return num(rows[0]?.id);
}

// Active rooms with no station yet, for the room choice: [{ id, label }].
export async function listFreeRooms(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT r.id, r.name AS room_name, f.name AS floor_name, bl.name AS building_name
       FROM rooms r JOIN floors f ON f.id = r.floor_id JOIN buildings bl ON bl.id = f.building_id
       LEFT JOIN ip_nursing_station_rooms sr ON sr.room_id = r.id
      WHERE bl.campus_id = ? AND bl.is_active = 1 AND f.is_active = 1 AND r.is_active = 1 AND sr.id IS NULL
      ORDER BY bl.name, f.level_number, r.name LIMIT 500`,
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), label: `${r.building_name} / ${r.floor_name} / ${r.room_name}` }));
}
