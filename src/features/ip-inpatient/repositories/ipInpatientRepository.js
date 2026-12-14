import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. The patients now in the clinic: admissions with status ADMITTED. A patient's station is worked out from the bed they lie in now
// (open allocation -> bed -> room -> station); no bed, or a room with no station, means no station. Lists are bounded and paged (rule 16).
const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const isoTime = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const num = (v) => (v == null ? null : Number(v));

const FROM = `FROM ip_admissions a
  JOIN patients pt ON pt.id = a.patient_id
  JOIN doctors cd ON cd.id = a.consultant_doctor_id
  JOIN doctors ad ON ad.id = a.admitting_doctor_id
  LEFT JOIN bed_allocations al ON al.admission_id = a.id AND al.released_at IS NULL
  LEFT JOIN beds b ON b.id = al.bed_id
  LEFT JOIN rooms r ON r.id = b.room_id
  LEFT JOIN ip_nursing_station_rooms sr ON sr.room_id = r.id
  LEFT JOIN ip_nursing_stations s ON s.id = sr.station_id`;

const COLUMNS = `a.id, a.ip_no, a.admitted_at, a.insurance_type, a.consultant_doctor_id, cd.full_name AS consultant_doctor_name,
  a.admitting_doctor_id, ad.full_name AS admitting_doctor_name, pt.id AS patient_id, pt.uhid, pt.full_name AS patient_name, pt.gender, pt.date_of_birth, pt.dob_is_estimated, pt.photo_file_name,
  b.bed_no, r.name AS room_name, s.id AS station_id, s.name AS station_name`;

const map = (r) => ({
  admissionId: Number(r.id),
  ipNo: r.ip_no,
  admittedAt: isoTime(r.admitted_at),
  insuranceType: r.insurance_type ?? null,
  patientId: Number(r.patient_id),
  uhid: r.uhid,
  patientName: r.patient_name,
  gender: r.gender ?? null,
  dateOfBirth: isoDate(r.date_of_birth),
  dobIsEstimated: Boolean(Number(r.dob_is_estimated ?? 0)),
  consultantDoctorId: Number(r.consultant_doctor_id),
  consultantDoctorName: r.consultant_doctor_name,
  admittingDoctorId: Number(r.admitting_doctor_id),
  admittingDoctorName: r.admitting_doctor_name,
  photoFileName: r.photo_file_name ?? null,
  bedNo: r.bed_no ?? null,
  roomName: r.room_name ?? null,
  stationId: num(r.station_id),
  stationName: r.station_name ?? null,
});

// The WHERE of the list: this campus, still admitted, and the filters that were given (station "none" = no station).
function where(campusId, { stationId, roomId, doctorId, q }) {
  const clauses = ["a.campus_id = ?", "a.status = 'ADMITTED'"];
  const params = [campusId];
  if (stationId === "none") clauses.push("s.id IS NULL");
  else if (stationId) {
    clauses.push("s.id = ?");
    params.push(stationId);
  }
  if (roomId) {
    clauses.push("r.id = ?");
    params.push(roomId);
  }
  if (doctorId) {
    clauses.push("a.consultant_doctor_id = ?");
    params.push(doctorId);
  }
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    clauses.push("(pt.full_name LIKE ? OR pt.uhid LIKE ? OR a.ip_no LIKE ?)");
    params.push(like, like, like);
  }
  return { sql: clauses.join(" AND "), params };
}

// One page of the admitted patients, newest admission first, and the total that match.
export async function listInpatients(campusId, filters, { limit, offset }, conn = db) {
  const { sql, params } = where(campusId, filters);
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE ${sql} ORDER BY a.admitted_at DESC, a.id DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`, params);
  const [[count]] = await conn.execute(`SELECT COUNT(*) AS n ${FROM} WHERE ${sql}`, params);
  return { rows: rows.map(map), total: Number(count.n) };
}

// One admission of the campus, whatever its status (the service decides whether it is an inpatient).
export async function getInpatient(campusId, admissionId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS}, a.status ${FROM} WHERE a.id = ? AND a.campus_id = ? LIMIT 1`, [admissionId, campusId]);
  return rows[0] ? { ...map(rows[0]), status: rows[0].status } : null;
}

// The stations offered in the filter: active ones of the campus: [{ id, name }].
export async function listActiveStations(campusId, conn = db) {
  const [rows] = await conn.execute("SELECT id, name FROM ip_nursing_stations WHERE campus_id = ? AND is_active = 1 ORDER BY name LIMIT 500", [campusId]);
  return rows.map((r) => ({ id: Number(r.id), name: r.name }));
}

// The wards: the rooms of the campus that have a bed in use: [{ id, name }].
export async function listWardRooms(campusId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT DISTINCT r.id, r.name FROM beds b JOIN rooms r ON r.id = b.room_id WHERE b.campus_id = ? AND b.is_active = 1 AND r.is_active = 1 ORDER BY r.name LIMIT 500",
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), name: r.name }));
}

// The consultant doctors who have an admitted patient now: [{ id, name }].
export async function listDoctorsWithInpatients(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT DISTINCT d.id, d.full_name FROM ip_admissions a JOIN doctors d ON d.id = a.consultant_doctor_id
      WHERE a.campus_id = ? AND a.status = 'ADMITTED' ORDER BY d.full_name LIMIT 500`,
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), name: r.full_name }));
}

// The admitted patients of each nursing station, and those with no station: [{ stationId | null, name, patients }]. Empty active stations are listed with 0.
export async function stationCounts(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT s.id AS station_id, s.name AS station_name, COUNT(a.id) AS n
       FROM ip_nursing_stations s
       LEFT JOIN ip_nursing_station_rooms sr ON sr.station_id = s.id
       LEFT JOIN rooms r ON r.id = sr.room_id
       LEFT JOIN beds b ON b.room_id = r.id
       LEFT JOIN bed_allocations al ON al.bed_id = b.id AND al.released_at IS NULL
       LEFT JOIN ip_admissions a ON a.id = al.admission_id AND a.status = 'ADMITTED' AND a.campus_id = s.campus_id
      WHERE s.campus_id = ? AND s.is_active = 1 GROUP BY s.id, s.name ORDER BY s.name LIMIT 200`,
    [campusId],
  );
  const stations = rows.map((r) => ({ stationId: Number(r.station_id), name: r.station_name, patients: Number(r.n) }));
  const [[none]] = await conn.execute(`SELECT COUNT(*) AS n ${FROM} WHERE a.campus_id = ? AND a.status = 'ADMITTED' AND s.id IS NULL`, [campusId]);
  return { stations, withoutStation: Number(none.n) };
}

// The figures of the day (a clinic date): admitted now, admitted today, discharged today, and discharges whose summary is not approved yet.
export async function dayFigures(campusId, today, conn = db) {
  const day = (col) => `DATE(CONVERT_TZ(${col}, '+00:00', '+05:30')) = ?`;
  const [[now]] = await conn.execute("SELECT COUNT(*) AS n FROM ip_admissions WHERE campus_id = ? AND status = 'ADMITTED'", [campusId]);
  const [[admitted]] = await conn.execute(`SELECT COUNT(*) AS n FROM ip_admissions WHERE campus_id = ? AND status <> 'CANCELLED' AND ${day("admitted_at")}`, [campusId, today]);
  const [[left]] = await conn.execute(`SELECT COUNT(*) AS n FROM ip_discharge_entries WHERE campus_id = ? AND status = 'ACTIVE' AND ${day("discharged_at")}`, [campusId, today]);
  const [[summary]] = await conn.execute("SELECT COUNT(*) AS n FROM ip_discharge_entries WHERE campus_id = ? AND status = 'ACTIVE' AND summary_status = 'PENDING'", [campusId]);
  return { admittedNow: Number(now.n), admittedToday: Number(admitted.n), dischargedToday: Number(left.n), summaryPending: Number(summary.n) };
}
