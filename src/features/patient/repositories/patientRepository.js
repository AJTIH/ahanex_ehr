import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only (CLAUDE.md rule 4): no validation, no permission checks, no business rules. Every write takes the caller's
// transaction connection as its last argument. Lists are bounded (rule 16).

const COLUMNS = `p.id, p.campus_id, p.uhid, p.full_name, p.full_name_search, p.date_of_birth, p.dob_is_estimated, p.gender,
       p.mobile_no, p.alt_mobile_no, p.email, p.category_id, c.name AS category_name, p.photo_file_name, p.medical_history,
       p.aadhaar_enc IS NOT NULL AS has_aadhaar, p.aadhaar_last4, p.abha_enc IS NOT NULL AS has_abha, p.abha_last4,
       p.other_id_type, p.other_id_enc IS NOT NULL AS has_other_id, p.other_id_last4,
       p.is_active, p.registered_at, p.updated_at`;
const FROM = "FROM patients p LEFT JOIN patient_categories c ON c.id = p.category_id";

const isoDate = (value) => (value == null ? null : value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10));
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
    categoryId: row.category_id == null ? null : Number(row.category_id),
    categoryName: row.category_name ?? null,
    photoFileName: row.photo_file_name ?? null,
    medicalHistory: row.medical_history,
    // Statutory identifiers: only whether each is on file and its last four characters. The full number never leaves the database through here.
    ids: {
      aadhaar: { present: Boolean(Number(row.has_aadhaar ?? 0)), last4: row.aadhaar_last4 ?? null },
      abha: { present: Boolean(Number(row.has_abha ?? 0)), last4: row.abha_last4 ?? null },
      otherId: { present: Boolean(Number(row.has_other_id ?? 0)), last4: row.other_id_last4 ?? null, type: row.other_id_type ?? null },
    },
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
    [d.campusId, d.uhid, d.fullName, d.fullNameSearch, d.dateOfBirth, d.dobIsEstimated ? 1 : 0, d.gender ?? null, d.mobileNo,
      d.altMobileNo ?? null, d.email ?? null, d.categoryId ?? null, d.medicalHistory ?? null, d.createdBy],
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

// Statutory identifiers. `columns` holds only the keys to change (aadhaar_enc, aadhaar_last4, abha_enc, abha_last4, other_id_type, other_id_enc,
// other_id_last4); a null value clears the column. The names come from this fixed list, never from the caller's text.
const ID_COLUMNS = ["aadhaar_enc", "aadhaar_last4", "abha_enc", "abha_last4", "other_id_type", "other_id_enc", "other_id_last4"];
export async function setIds(id, columns, updatedBy, conn = db) {
  const keys = ID_COLUMNS.filter((key) => key in columns);
  if (keys.length === 0) return;
  await conn.execute(`UPDATE patients SET ${keys.map((key) => `${key} = ?`).join(", ")}, updated_by = ? WHERE id = ?`, [...keys.map((key) => columns[key]), updatedBy, id]);
}

// The stored (encrypted) value of one identifier, for the audited reveal only. `column` is one of the three *_enc names.
export async function getIdCipher(id, column, conn = db) {
  if (!["aadhaar_enc", "abha_enc", "other_id_enc"].includes(column)) throw new Error("Unknown identifier column.");
  const [rows] = await conn.execute(`SELECT ${column} AS cipher, other_id_type FROM patients WHERE id = ? LIMIT 1`, [id]);
  return rows[0] ? { cipher: rows[0].cipher, otherIdType: rows[0].other_id_type } : null;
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
    [campusId, mobileNo, dateOfBirth ?? null],
  );
  return rows.map(mapPatient);
}

// One search box, three kinds of term (the service decides which): the UHID (exact), the start of a mobile number, or the words
// of a name (every word is a prefix, all must match; each word at least 3 characters, the full-text index ignores shorter ones).
// `isActive`: true / false, or null for both. Returns { rows, total } for one page.
export async function searchPatients({ campusId, uhid = null, mobilePrefix = null, nameTokens = [], uhidNumber = null, isActive = null, limit = 25, offset = 0 }, conn = db) {
  const where = ["p.campus_id = ?"];
  const params = [campusId];
  if (uhid) {
    where.push("p.uhid = ?");
    params.push(uhid);
  }
  // Only digits typed: the number part of the UHID (10 finds UHID000010) and, from 4 digits, the start of a mobile number.
  if (uhidNumber !== null && uhidNumber !== undefined) {
    const number = String(uhidNumber).replace(/\D/g, "");
    if (mobilePrefix) {
      where.push("(p.mobile_no LIKE ? OR CAST(REGEXP_SUBSTR(p.uhid, '[0-9]+$') AS UNSIGNED) = ?)");
      params.push(`${mobilePrefix.replace(/\D/g, "")}%`, number);
    } else {
      where.push("CAST(REGEXP_SUBSTR(p.uhid, '[0-9]+$') AS UNSIGNED) = ?");
      params.push(number);
    }
  } else if (mobilePrefix) {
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
