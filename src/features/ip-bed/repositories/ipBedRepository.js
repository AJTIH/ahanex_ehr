import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. A bed is never deleted (deactivate). Allocations are append-only: the open row is closed when the patient moves or leaves.
// The location tree (buildings, floors, rooms) belongs to the Campus module; it is only read here. Lists are bounded (rule 16).
const LIST_LIMIT = 1000;

const isoTime = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const num = (v) => (v == null ? null : Number(v));

const BED_SELECT = `SELECT b.id, b.campus_id, b.room_id, b.bed_no, b.category, b.room_type_id, rt.name AS room_type_name, b.status, b.status_note, b.is_active,
       r.name AS room_name, f.id AS floor_id, f.name AS floor_name, f.level_number, bl.id AS building_id, bl.name AS building_name,
       al.admission_id, al.allocated_at, ip.ip_no, pt.full_name AS patient_name, pt.uhid
  FROM beds b
  JOIN room_types rt ON rt.id = b.room_type_id
  JOIN rooms r ON r.id = b.room_id
  JOIN floors f ON f.id = r.floor_id
  JOIN buildings bl ON bl.id = f.building_id
  LEFT JOIN bed_allocations al ON al.bed_id = b.id AND al.released_at IS NULL
  LEFT JOIN ip_admissions ip ON ip.id = al.admission_id
  LEFT JOIN patients pt ON pt.id = ip.patient_id`;

const mapBed = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  roomId: Number(r.room_id),
  bedNo: r.bed_no,
  category: r.category, // the room type code (kept for the room rent until it reads the room type)
  roomTypeId: Number(r.room_type_id),
  roomTypeName: r.room_type_name,
  status: r.status,
  statusNote: r.status_note ?? null,
  isActive: Boolean(Number(r.is_active)),
  roomName: r.room_name,
  floorId: Number(r.floor_id),
  floorName: r.floor_name,
  levelNumber: Number(r.level_number),
  buildingId: Number(r.building_id),
  buildingName: r.building_name,
  occupant: r.admission_id == null ? null : { admissionId: Number(r.admission_id), ipNo: r.ip_no, patientName: r.patient_name, uhid: r.uhid, since: isoTime(r.allocated_at) },
});

// Every bed of the campus with where it is and who lies in it (an inactive one only when asked), in building / floor / room order.
export async function listBeds(campusId, { includeInactive = false } = {}, conn = db) {
  const [rows] = await conn.execute(`${BED_SELECT} WHERE b.campus_id = ? ${includeInactive ? "" : "AND b.is_active = 1"} ORDER BY bl.name, f.level_number, r.name, b.bed_no LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows.map(mapBed);
}

export async function getBed(id, conn = db) {
  const [rows] = await conn.execute(`${BED_SELECT} WHERE b.id = ? LIMIT 1`, [id]);
  return rows[0] ? mapBed(rows[0]) : null;
}

// The bed locked for the rest of the transaction (an allocation, a transfer and a status change queue up here).
export async function lockBed(id, conn = db) {
  await conn.execute("SELECT id FROM beds WHERE id = ? FOR UPDATE", [id]);
  return getBed(id, conn);
}

// The active rooms of the campus with where they are, for the Add bed form: [{ id, label }].
export async function listRooms(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT r.id, r.name AS room_name, f.name AS floor_name, bl.name AS building_name
       FROM rooms r JOIN floors f ON f.id = r.floor_id JOIN buildings bl ON bl.id = f.building_id
      WHERE bl.campus_id = ? AND bl.is_active = 1 AND f.is_active = 1 AND r.is_active = 1 ORDER BY bl.name, f.level_number, r.name LIMIT 500`,
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), label: `${r.building_name} / ${r.floor_name} / ${r.room_name}` }));
}

export async function getRoomOfCampus(campusId, roomId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT r.id FROM rooms r JOIN floors f ON f.id = r.floor_id JOIN buildings bl ON bl.id = f.building_id
      WHERE r.id = ? AND bl.campus_id = ? AND bl.is_active = 1 AND f.is_active = 1 AND r.is_active = 1 LIMIT 1`,
    [roomId, campusId],
  );
  return rows[0] ? Number(rows[0].id) : null;
}

export async function insertBed(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO beds (campus_id, room_id, bed_no, category, room_type_id, created_by) VALUES (?, ?, ?, ?, ?, ?)", [d.campusId, d.roomId, d.bedNo, d.category, d.roomTypeId, d.createdBy]);
  return Number(result.insertId);
}

export async function updateBed(id, d, conn = db) {
  await conn.execute("UPDATE beds SET category = ?, room_type_id = ?, is_active = ?, updated_by = ? WHERE id = ?", [d.category, d.roomTypeId, d.isActive ? 1 : 0, d.updatedBy, id]);
}

export async function setBedStatus(id, { status, note, userId }, conn = db) {
  await conn.execute("UPDATE beds SET status = ?, status_note = ?, updated_by = ? WHERE id = ?", [status, note ?? null, userId, id]);
}

export async function insertAllocation(d, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO bed_allocations (campus_id, admission_id, bed_id, category, room_type_id, allocated_at, allocated_by, note) VALUES (?, ?, ?, ?, ?, COALESCE(?, UTC_TIMESTAMP(3)), ?, ?)",
    [d.campusId, d.admissionId, d.bedId, d.category, d.roomTypeId, d.allocatedAt ?? null, d.allocatedBy, d.note ?? null],
  );
  return Number(result.insertId);
}

// The open allocation of an admission (where the patient lies now), or null. Locked for the rest of the transaction.
export async function getOpenAllocation(admissionId, conn = db) {
  const [rows] = await conn.execute("SELECT id, bed_id, category, room_type_id, allocated_at FROM bed_allocations WHERE admission_id = ? AND released_at IS NULL LIMIT 1 FOR UPDATE", [admissionId]);
  return rows[0] ? { id: Number(rows[0].id), bedId: Number(rows[0].bed_id), category: rows[0].category, roomTypeId: Number(rows[0].room_type_id), allocatedAt: isoTime(rows[0].allocated_at) } : null;
}

export async function closeAllocation(id, { userId, reason, note = null, releasedAt = null }, conn = db) {
  await conn.execute("UPDATE bed_allocations SET released_at = COALESCE(?, UTC_TIMESTAMP(3)), released_by = ?, release_reason = ?, note = COALESCE(?, note) WHERE id = ? AND released_at IS NULL", [releasedAt, userId, reason, note, id]);
}

// Where an admission lay, oldest first.
export async function listAllocations(admissionId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT al.id, al.bed_id, al.category, al.room_type_id, rt.name AS room_type_name, al.allocated_at, al.released_at, al.release_reason, al.note, b.bed_no, r.name AS room_name, f.name AS floor_name, bl.name AS building_name
       FROM bed_allocations al JOIN room_types rt ON rt.id = al.room_type_id JOIN beds b ON b.id = al.bed_id JOIN rooms r ON r.id = b.room_id JOIN floors f ON f.id = r.floor_id JOIN buildings bl ON bl.id = f.building_id
      WHERE al.admission_id = ? ORDER BY al.allocated_at, al.id LIMIT 100`,
    [admissionId],
  );
  return rows.map((r) => ({ id: Number(r.id), bedId: Number(r.bed_id), category: r.category, roomTypeId: Number(r.room_type_id), roomTypeName: r.room_type_name, allocatedAt: isoTime(r.allocated_at), releasedAt: isoTime(r.released_at), releaseReason: r.release_reason ?? null, note: r.note ?? null, bedNo: r.bed_no, roomName: r.room_name, floorName: r.floor_name, buildingName: r.building_name }));
}

// Admissions that stand and have no bed yet, for the "Allocate" dialog: [{ id, ipNo, patientName, uhid }].
export async function listAdmissionsWithoutBed(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, a.ip_no, pt.full_name, pt.uhid FROM ip_admissions a JOIN patients pt ON pt.id = a.patient_id
      WHERE a.campus_id = ? AND a.status = 'ADMITTED' AND NOT EXISTS (SELECT 1 FROM bed_allocations al WHERE al.admission_id = a.id AND al.released_at IS NULL)
      ORDER BY a.admitted_at DESC LIMIT 200`,
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), ipNo: r.ip_no, patientName: r.full_name, uhid: r.uhid }));
}

// Just enough of an admission to allocate it: campus, status. Locked.
export async function lockAdmissionForBed(admissionId, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, status, ip_no FROM ip_admissions WHERE id = ? LIMIT 1 FOR UPDATE", [admissionId]);
  return rows[0] ? { id: Number(rows[0].id), campusId: Number(rows[0].campus_id), status: rows[0].status, ipNo: rows[0].ip_no } : null;
}

export async function countsByStatus(campusId, conn = db) {
  const [rows] = await conn.execute("SELECT status, COUNT(*) AS n FROM beds WHERE campus_id = ? AND is_active = 1 GROUP BY status", [campusId]);
  return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
}

export { num };
