import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. Every write takes the caller's transaction connection as its last argument; lists are bounded (rule 16).

const LIST_LIMIT = 500;
const COLUMNS = `d.id, d.campus_id, d.full_name, d.qualification, COALESCE(sp.name, d.speciality) AS speciality, d.speciality_id, d.specialization_id, sz.name AS specialization_name, d.registration_no, d.mobile_no, d.user_id,
       u.username AS user_username, u.display_name AS user_display_name, d.photo_file_name, d.is_active`;
const FROM = "FROM doctors d LEFT JOIN users u ON u.id = d.user_id LEFT JOIN specialities sp ON sp.id = d.speciality_id LEFT JOIN doctor_specializations sz ON sz.id = d.specialization_id";

export function mapDoctor(r) {
  return {
    id: Number(r.id),
    campusId: Number(r.campus_id),
    fullName: r.full_name,
    qualification: r.qualification,
    speciality: r.speciality,
    specialityId: r.speciality_id == null ? null : Number(r.speciality_id),
    specializationId: r.specialization_id == null ? null : Number(r.specialization_id),
    specializationName: r.specialization_name ?? null,
    registrationNo: r.registration_no,
    mobileNo: r.mobile_no,
    userId: r.user_id == null ? null : Number(r.user_id),
    userUsername: r.user_username ?? null,
    userDisplayName: r.user_display_name ?? null,
    photoFileName: r.photo_file_name ?? null,
    isActive: Boolean(Number(r.is_active)),
  };
}

export async function listDoctors(campusId, { activeOnly = false } = {}, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS} ${FROM} WHERE d.campus_id = ? ${activeOnly ? "AND d.is_active = 1" : ""} ORDER BY d.full_name, d.id LIMIT ${LIST_LIMIT}`,
    [campusId],
  );
  return rows.map(mapDoctor);
}

export async function getDoctor(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE d.id = ? LIMIT 1`, [id]);
  return rows[0] ? mapDoctor(rows[0]) : null;
}

export async function findByRegistrationNo(campusId, registrationNo, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM doctors WHERE campus_id = ? AND registration_no = ? LIMIT 1", [campusId, registrationNo]);
  return rows[0] ? Number(rows[0].id) : null;
}

export async function findByUserId(userId, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM doctors WHERE user_id = ? LIMIT 1", [userId]);
  return rows[0] ? Number(rows[0].id) : null;
}

// Logins that could be linked to a doctor: active, and not already the login of another doctor. `keepDoctorId` is the doctor being
// edited, whose own login stays in the list.
export async function listLinkableUsers(keepDoctorId = 0, conn = db) {
  const [rows] = await conn.execute(
    `SELECT u.id, u.username, u.display_name FROM users u
      WHERE u.status = 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM doctors d WHERE d.user_id = u.id AND d.id <> ?)
      ORDER BY u.display_name, u.id LIMIT ${LIST_LIMIT}`,
    [keepDoctorId],
  );
  return rows.map((r) => ({ id: Number(r.id), username: r.username, displayName: r.display_name }));
}

export async function insertDoctor(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO doctors (campus_id, full_name, qualification, speciality, speciality_id, specialization_id, registration_no, mobile_no, user_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.fullName, d.qualification ?? null, d.speciality ?? null, d.specialityId ?? null, d.specializationId ?? null, d.registrationNo ?? null, d.mobileNo ?? null, d.userId ?? null, d.createdBy],
  );
  return Number(result.insertId);
}

export async function updateDoctor(id, d, conn = db) {
  await conn.execute(
    `UPDATE doctors SET full_name = ?, qualification = ?, speciality = ?, speciality_id = ?, specialization_id = ?, registration_no = ?, mobile_no = ?, user_id = ?, is_active = ?, updated_by = ?
      WHERE id = ?`,
    [d.fullName, d.qualification ?? null, d.speciality ?? null, d.specialityId ?? null, d.specializationId ?? null, d.registrationNo ?? null, d.mobileNo ?? null, d.userId ?? null, d.isActive ? 1 : 0, d.updatedBy, id],
  );
}

export async function setPhotoFileName(id, fileName, updatedBy, conn = db) {
  await conn.execute("UPDATE doctors SET photo_file_name = ?, updated_by = ? WHERE id = ?", [fileName, updatedBy, id]);
}
