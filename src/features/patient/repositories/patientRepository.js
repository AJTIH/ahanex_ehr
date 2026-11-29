import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only (CLAUDE.md rule 4): no validation, no permission checks, no business rules. Every write takes the caller's
// transaction connection as its last argument. Lists are bounded (rule 16).

const COLUMNS = `p.id, p.campus_id, p.uhid, p.full_name, p.full_name_search, p.date_of_birth, p.dob_is_estimated, p.gender,
       p.mobile_no, p.alt_mobile_no, p.email, p.category_id, c.name AS category_name, p.photo_file_name, p.medical_history,
       p.is_active, p.registered_at, p.updated_at`;
const FROM = "FROM patients p JOIN patient_categories c ON c.id = p.category_id";

const isoDate = (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10));
const isoTime = (value) => (value instanceof Date ? value.toISOString() : String(value));

// Database row -> camelCase patient. The birth date is a plain "YYYY-MM-DD" string (a DATE has no time zone).
export function mapPatient(row) {
  return {
    id: Number(row.id),
    campusId: Number(row.campus_id),
    uhid: row.uhid,
    fullName: row.full_name,
    fullNameSearch: row.full_name_search,
    dateOfBirth: isoDate(row.date_of_birth),
    dobIsEstimated: Boolean(Number(row.dob_is_estimated)),
    gender: row.gender,
    mobileNo: row.mobile_no,
    altMobileNo: row.alt_mobile_no,
    email: row.email,
    categoryId: Number(row.category_id),
    categoryName: row.category_name,
    photoFileName: row.photo_file_name ?? null,
    medicalHistory: row.medical_history,
    isActive: Boolean(Number(row.is_active)),
    registeredAt: isoTime(row.registered_at),
    updatedAt: isoTime(row.updated_at),
  };
}

export async function insertPatient(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO patients (campus_id, uhid, full_name, full_name_search, date_of_birth, dob_is_estimated, gender, mobile_no,
                           alt_mobile_no, email, category_id, medical_history, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.uhid, d.fullName, d.fullNameSearch, d.dateOfBirth, d.dobIsEstimated ? 1 : 0, d.gender, d.mobileNo,
      d.altMobileNo ?? null, d.email ?? null, d.categoryId, d.medicalHistory ?? null, d.createdBy],
  );
  return Number(result.insertId);
}

export async function getPatientById(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE p.id = ? LIMIT 1`, [id]);
  return rows[0] ? mapPatient(rows[0]) : null;
}

export async function getPatientByUhid(campusId, uhid, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} ${FROM} WHERE p.campus_id = ? AND p.uhid = ? LIMIT 1`, [campusId, uhid]);
  return rows[0] ? mapPatient(rows[0]) : null;
}

// Demographics only. Allergies, medical history, the photo and the active flag have their own functions because they have
// their own rights.
export async function updateDemographics(id, d, conn = db) {
  await conn.execute(
    `UPDATE patients SET full_name = ?, full_name_search = ?, date_of_birth = ?, dob_is_estimated = ?, gender = ?, mobile_no = ?,
            alt_mobile_no = ?, email = ?, category_id = ?, updated_by = ? WHERE id = ?`,
    [d.fullName, d.fullNameSearch, d.dateOfBirth, d.dobIsEstimated ? 1 : 0, d.gender, d.mobileNo, d.altMobileNo ?? null,
      d.email ?? null, d.categoryId, d.updatedBy, id],
  );
}

export async function updateMedicalHistory(id, medicalHistory, updatedBy, conn = db) {
  await conn.execute("UPDATE patients SET medical_history = ?, updated_by = ? WHERE id = ?", [medicalHistory ?? null, updatedBy, id]);
}

export async function setPhotoFileName(id, fileName, updatedBy, conn = db) {
  await conn.execute("UPDATE patients SET photo_file_name = ?, updated_by = ? WHERE id = ?", [fileName, updatedBy, id]);
}

export async function setActive(id, isActive, updatedBy, conn = db) {
  await conn.execute("UPDATE patients SET is_active = ?, updated_by = ? WHERE id = ?", [isActive ? 1 : 0, updatedBy, id]);
}

// Patients that may be the same person as the one being registered: the same mobile, or the same birth date (the rules in
// rules/duplicate-rules.js decide how alike they are). Bounded, newest first. Both columns are indexed.
export async function findDuplicateCandidates({ campusId, mobileNo, dateOfBirth, limit = 50 }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS} ${FROM}
      WHERE p.campus_id = ? AND (p.mobile_no = ? OR p.date_of_birth = ?)
      ORDER BY p.registered_at DESC
      LIMIT ${Math.min(Number(limit) || 50, 200)}`,
    [campusId, mobileNo, dateOfBirth],
  );
  return rows.map(mapPatient);
}

// One search box, three kinds of term (the service decides which): the UHID (exact), the start of a mobile number, or the words
// of a name (every word is a prefix, all must match; each word at least 3 characters, the full-text index ignores shorter ones).
// `isActive`: true / false, or null for both. Returns { rows, total } for one page.
export async function searchPatients({ campusId, uhid = null, mobilePrefix = null, nameTokens = [], isActive = null, limit = 25, offset = 0 }, conn = db) {
  const where = ["p.campus_id = ?"];
  const params = [campusId];
  if (uhid) {
    where.push("p.uhid = ?");
    params.push(uhid);
  }
  if (mobilePrefix) {
    where.push("p.mobile_no LIKE ?");
    params.push(`${mobilePrefix.replace(/\D/g, "")}%`);
  }
  if (nameTokens.length > 0) {
    where.push("MATCH(p.full_name_search) AGAINST (? IN BOOLEAN MODE)");
    params.push(nameTokens.map((token) => `+${token.replace(/[^\p{L}\p{N}\p{M}]/gu, "")}*`).join(" "));
  }
  if (isActive !== null) {
    where.push("p.is_active = ?");
    params.push(isActive ? 1 : 0);
  }
  const whereSql = where.join(" AND ");
  const pageSize = Math.min(Math.max(Number(limit) || 25, 1), 100);
  const skip = Math.max(Number(offset) || 0, 0);

  const [rows] = await conn.execute(
    `SELECT ${COLUMNS} ${FROM} WHERE ${whereSql} ORDER BY p.registered_at DESC, p.id DESC LIMIT ${pageSize} OFFSET ${skip}`,
    params,
  );
  const [[count]] = await conn.execute(`SELECT COUNT(*) AS n ${FROM} WHERE ${whereSql}`, params);
  return { rows: rows.map(mapPatient), total: Number(count.n) };
}
