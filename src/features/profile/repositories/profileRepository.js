import "server-only";
import { db } from "@/lib/db/mysql";
import { errors, isDuplicateEntryError } from "@/lib/errors";

// DATE columns are read as 'YYYY-MM-DD' text, so no time zone can shift a calendar date.
const DAY = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;

export async function getPerson(personId, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, full_name, mobile_no, email FROM persons WHERE id = ? LIMIT 1", [personId]);
  return rows[0] ?? null;
}

// Maps the employee id of a route to its person. No authorization here: the page authorizes through profileAccess.
export async function getPersonIdOfEmployee(employeeId, conn = db) {
  const [rows] = await conn.execute("SELECT person_id, campus_id FROM employees WHERE id = ? LIMIT 1", [employeeId]);
  return rows[0] ?? null;
}

// The person's ACTIVE term, else the most recent one, with the department / designation of its latest open assignment
// (a term without any placement still returns, with those columns NULL). This is the record every scope check uses.
export async function getCurrentTerm(personId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT e.id AS employee_id, e.employee_no, em.emp_id, e.status,
            e.organization_id, o.name AS organization_name, ec.name AS category_name, ec.stage,
            a.department_id, d.name AS department_name,
            a.designation_id, g.name AS designation_name,
            ${DAY("e.term_start")} AS term_start, ${DAY("e.term_end")} AS term_end, ${DAY("em.started_on")} AS employment_start
       FROM employees e
       JOIN employments em ON em.id = e.employment_id
       JOIN organizations o ON o.id = e.organization_id
       JOIN employment_categories ec ON ec.id = e.employment_category_id
       LEFT JOIN employment_assignments a ON a.id = (
         SELECT x.id FROM employment_assignments x WHERE x.employee_id = e.id ORDER BY (x.effective_to IS NULL) DESC, x.effective_from DESC, x.id DESC LIMIT 1)
       LEFT JOIN departments d ON d.id = a.department_id
       LEFT JOIN designations g ON g.id = a.designation_id
      WHERE e.person_id = ?
      ORDER BY (e.status = 'ACTIVE') DESC, e.term_start DESC, e.id DESC
      LIMIT 1`,
    [personId],
  );
  return rows[0] ?? null;
}

// ---- Section data. Named columns, `conn` last. No rule here: profileService decides what may be written. ----

export async function getProfileRow(personId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT person_id, ${DAY("date_of_birth")} AS date_of_birth, gender, marital_status, spouse_or_guardian, blood_group_id, religion_id, nationality_id,
            phone, secondary_phone, is_doctor, doctor_type_id, grade_id, notice_period_days, remarks
       FROM person_profiles WHERE person_id = ? LIMIT 1`,
    [personId],
  );
  return rows[0] ?? null;
}

// The row exists after this (a profile is filled in over time, so the first save of a section that needs it creates it).
export async function ensureProfileRow(personId, userId, conn = db) {
  await conn.execute("INSERT INTO person_profiles (person_id, created_by, updated_by) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE person_id = person_id", [personId, userId ?? null, userId ?? null]);
}

export async function updateProfilePersonal(personId, d, conn = db) {
  await conn.execute(
    `UPDATE person_profiles
        SET date_of_birth = ?, gender = ?, marital_status = ?, spouse_or_guardian = ?, blood_group_id = ?, religion_id = ?, nationality_id = ?,
            grade_id = ?, is_doctor = ?, doctor_type_id = ?, notice_period_days = ?, remarks = ?, updated_by = ?
      WHERE person_id = ?`,
    [d.dateOfBirth ?? null, d.gender ?? null, d.maritalStatus ?? null, d.spouseOrGuardian ?? null, d.bloodGroupId ?? null, d.religionId ?? null, d.nationalityId ?? null, d.gradeId ?? null, d.isDoctor ? 1 : 0, d.isDoctor ? (d.doctorTypeId ?? null) : null, d.noticePeriodDays ?? null, d.remarks ?? null, d.userId ?? null, personId],
  );
}

export async function updateProfilePhone(personId, d, conn = db) {
  await conn.execute("UPDATE person_profiles SET phone = ?, secondary_phone = ?, updated_by = ? WHERE person_id = ?", [d.phone ?? null, d.secondaryPhone ?? null, d.userId ?? null, personId]);
}

// Only the two contact columns of the person (the name and the rest belong to the employee screens).
export async function updatePersonContact(personId, d, conn = db) {
  await conn.execute("UPDATE persons SET mobile_no = ?, email = ?, updated_by = ? WHERE id = ?", [d.mobileNo ?? null, d.email ?? null, d.userId ?? null, personId]);
}

export async function listAddresses(personId, conn = db) {
  const [rows] = await conn.execute("SELECT kind, line1, line2, pincode, state_id, district_id, locality_id FROM person_addresses WHERE person_id = ? ORDER BY kind", [personId]);
  return rows;
}

// A locality with the district and state above it (the chain is what makes "region" fill the rest of an address). Null when it is not an active row of the campus.
export async function getLocalityChain(localityId, campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT l.id AS locality_id, l.pincode, l.district_id, d.state_id
       FROM localities l JOIN districts d ON d.id = l.district_id JOIN states s ON s.id = d.state_id
      WHERE l.id = ? AND l.campus_id = ? AND l.is_active = 1 AND d.is_active = 1 AND s.is_active = 1 LIMIT 1`,
    [localityId, campusId],
  );
  return rows[0] ?? null;
}

// One row per person and kind (UNIQUE): insert, or replace the fields of the existing row. A row is never deleted.
export async function upsertAddress(personId, kind, d, conn = db) {
  await conn.execute(
    `INSERT INTO person_addresses (person_id, kind, line1, line2, pincode, state_id, district_id, locality_id, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE line1 = VALUES(line1), line2 = VALUES(line2), pincode = VALUES(pincode), state_id = VALUES(state_id),
                             district_id = VALUES(district_id), locality_id = VALUES(locality_id), updated_by = VALUES(updated_by)`,
    [personId, kind, d.line1, d.line2 ?? null, d.pincode ?? null, d.stateId ?? null, d.districtId ?? null, d.localityId ?? null, d.userId ?? null, d.userId ?? null],
  );
}

export async function listLanguages(personId, conn = db) {
  const [rows] = await conn.execute("SELECT language_code, other_name, can_read, can_write, can_speak FROM person_languages WHERE person_id = ? ORDER BY id", [personId]);
  return rows;
}

export async function deleteLanguages(personId, conn = db) {
  await conn.execute("DELETE FROM person_languages WHERE person_id = ?", [personId]);
}

export async function insertLanguage(personId, d, conn = db) {
  await conn.execute(
    "INSERT INTO person_languages (person_id, language_code, other_name, can_read, can_write, can_speak, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [personId, d.code, d.otherName ?? null, d.canRead ? 1 : 0, d.canWrite ? 1 : 0, d.canSpeak ? 1 : 0, d.userId ?? null, d.userId ?? null],
  );
}

export async function getVerification(personId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT required, status, remarks, second_level_required, second_level_status, second_level_remarks FROM person_verifications WHERE person_id = ? LIMIT 1",
    [personId],
  );
  return rows[0] ?? null;
}

export async function upsertVerification(personId, d, conn = db) {
  await conn.execute(
    `INSERT INTO person_verifications (person_id, required, status, remarks, second_level_required, second_level_status, second_level_remarks, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE required = VALUES(required), status = VALUES(status), remarks = VALUES(remarks), second_level_required = VALUES(second_level_required),
                             second_level_status = VALUES(second_level_status), second_level_remarks = VALUES(second_level_remarks), updated_by = VALUES(updated_by)`,
    [personId, d.required ? 1 : 0, d.status ?? null, d.remarks ?? null, d.secondLevelRequired ? 1 : 0, d.secondLevelStatus ?? null, d.secondLevelRemarks ?? null, d.userId ?? null, d.userId ?? null],
  );
}

// ---- Optimistic-lock tokens (person_profile_sections) ----
// A token is read as ISO text with milliseconds ('2026-11-22T10:15:30.123Z') built in SQL, and written from the same text, so the value a
// page loads is exactly what the next save compares: no JS Date / time-zone conversion in between (DATETIME has no zone).
const TOKEN = "CONCAT(DATE_FORMAT(updated_at, '%Y-%m-%dT%H:%i:%s.'), LPAD(FLOOR(MICROSECOND(updated_at) / 1000), 3, '0'), 'Z')";
const toDbTime = (iso) => iso.slice(0, 23).replace("T", " "); // '2026-11-22 10:15:30.123'
const staleSection = () => errors.conflict("This section was changed by someone else. Reload and try again.");

// { PERSONAL: '...Z', ... } for the sections that have ever been saved.
export async function listSectionTokens(personId, conn = db) {
  const [rows] = await conn.execute(`SELECT section, ${TOKEN} AS token FROM person_profile_sections WHERE person_id = ?`, [personId]);
  return Object.fromEntries(rows.map((row) => [row.section, row.token]));
}

export async function getSectionToken(personId, section, conn = db) {
  const [rows] = await conn.execute(`SELECT ${TOKEN} AS token FROM person_profile_sections WHERE person_id = ? AND section = ? LIMIT 1`, [personId, section]);
  return rows[0]?.token ?? null;
}

// Inside the caller's transaction: moves the token of a section from `expectedUpdatedAt` to a NEW time and returns the new ISO text.
// null = the section was never saved: INSERT the row (a row that already exists, or a concurrent first save, is a conflict).
// Otherwise one guarded UPDATE; if it does not change exactly one row, someone saved first: conflict. The new time is the current UTC
// millisecond, forced to be at least 1 ms after the expected one, so a token never repeats.
export async function touchSection(personId, section, expectedUpdatedAt, conn = db, userId = null) {
  let nextMs = Date.now();
  if (expectedUpdatedAt != null) {
    const expectedMs = Date.parse(expectedUpdatedAt);
    if (Number.isNaN(expectedMs)) throw staleSection();
    if (nextMs <= expectedMs) nextMs = expectedMs + 1;
  }
  const next = new Date(nextMs).toISOString();
  if (expectedUpdatedAt == null) {
    try {
      await conn.execute("INSERT INTO person_profile_sections (person_id, section, updated_at, updated_by) VALUES (?, ?, ?, ?)", [personId, section, toDbTime(next), userId ?? null]);
    } catch (error) {
      if (isDuplicateEntryError(error)) throw staleSection();
      throw error;
    }
  } else {
    const [result] = await conn.execute("UPDATE person_profile_sections SET updated_at = ?, updated_by = ? WHERE person_id = ? AND section = ? AND updated_at = ?", [
      toDbTime(next),
      userId ?? null,
      personId,
      section,
      toDbTime(expectedUpdatedAt),
    ]);
    if (result.affectedRows !== 1) throw staleSection();
  }
  return next;
}

// For code OUTSIDE the profile that changes data a section shows (the employee screen edits persons.mobile_no / email): moves the token
// of the section forward in the caller's transaction, so a profile page loaded before that change is refused as stale. Creates the token
// row when the section was never saved. NOW(3) is UTC (the pool pins every connection to UTC) and is stored in the same DATETIME(3) format as
// touchSection writes; GREATEST keeps it strictly newer than the stored one even if the clock has not moved.
export async function bumpSection(personId, section, userId, conn = db) {
  await conn.execute(
    `INSERT INTO person_profile_sections (person_id, section, updated_at, updated_by) VALUES (?, ?, NOW(3), ?)
     ON DUPLICATE KEY UPDATE updated_at = GREATEST(NOW(3), updated_at + INTERVAL 1000 MICROSECOND), updated_by = VALUES(updated_by)`,
    [personId, section, userId ?? null],
  );
}

// Locks the person row for the rest of the transaction and returns its CURRENT (committed) mobile number and e-mail. Taken AFTER authorization and BEFORE the token row (persons -> token), the same order the employee screen
// uses, so two saves cannot deadlock on the two locks.
export async function lockPerson(personId, conn = db) {
  const [rows] = await conn.execute("SELECT id, mobile_no, email FROM persons WHERE id = ? FOR UPDATE", [personId]);
  return rows[0] ?? null;
}

// ---- Recent changes (the audit trail of this person's profile) ----
// The newest profile changes: who, what (the audit row's own summary: field NAMES only, never a value) and when. Statutory and bank changes
// are included only when the caller says the viewer holds both sensitive keys. Only CREATE / UPDATE rows whose summary starts with "Profile":
// the employee screen's own audit rows about the same person are not profile changes.
const PERSON_KEYED = ["person_profiles", "persons", "person_verifications"];
const SENSITIVE_KEYED = ["person_statutory", "person_bank"];
const ROW_KEYED = ["person_relatives", "person_qualifications", "person_registrations", "person_experience", "person_documents"];

export async function listRecentChanges(personId, { includeSensitive = false, limit = 8 } = {}, conn = db) {
  const keyed = includeSensitive ? [...PERSON_KEYED, ...SENSITIVE_KEYED] : PERSON_KEYED;
  const bound = Math.min(Math.max(Number(limit) || 8, 1), 20); // inlined below: a LIMIT is not a place for a placeholder
  const [rows] = await conn.execute(
    `SELECT a.id, a.summary, a.event_type, DATE_FORMAT(a.event_time, '%Y-%m-%dT%H:%i:%s.000Z') AS at, COALESCE(u.display_name, 'System') AS actor
       FROM audit_events a
       LEFT JOIN users u ON u.id = a.actor_user_id
      WHERE a.event_type IN ('CREATE', 'UPDATE')
        AND a.summary LIKE 'Profile%'
        AND ( (a.entity_type IN (${keyed.map(() => "?").join(", ")}) AND a.entity_id = ?)
           OR (a.entity_type IN (${ROW_KEYED.map(() => "?").join(", ")}) AND CAST(JSON_UNQUOTE(JSON_EXTRACT(a.new_values, '$.personId')) AS UNSIGNED) = ?) )
      ORDER BY a.id DESC
      LIMIT ${bound}`,
    [...keyed, personId, ...ROW_KEYED, personId],
  );
  return rows.map((row) => ({ id: Number(row.id), summary: row.summary, eventType: row.event_type, at: row.at, actor: row.actor }));
}
