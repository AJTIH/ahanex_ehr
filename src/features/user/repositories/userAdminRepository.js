import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. Admin-side user queries; login/session queries live in userRepository.
// password_hash is never selected here.

export async function listUsers(conn = db) {
  const [rows] = await conn.execute(
    `SELECT u.id, u.username, u.email, u.otp_enabled, u.sensitive_access, u.display_name, u.status, u.last_login_at, u.person_id,
            (SELECT e.employee_no FROM employees e WHERE e.person_id = u.person_id ORDER BY (e.status = 'ACTIVE') DESC, e.term_start DESC, e.id DESC LIMIT 1) AS employee_no,
            (u.locked_until IS NOT NULL AND u.locked_until > NOW(3)) AS is_locked,
            GROUP_CONCAT(DISTINCT CONCAT(r.name, ' @ ', p.code) ORDER BY p.code, r.name SEPARATOR ', ') AS roles
       FROM users u
       LEFT JOIN user_role_assignments a ON a.user_id = u.id
       LEFT JOIN roles r ON r.id = a.role_id
       LEFT JOIN campuses p ON p.id = a.campus_id
      GROUP BY u.id
      ORDER BY u.username`,
  );
  return rows;
}

export async function getUserDetail(id, conn = db) {
  const [rows] = await conn.execute(
    `SELECT id, username, email, mobile, gender, otp_enabled, mfa_disabled, sensitive_access, display_name, person_id, status, last_login_at,
            (locked_until IS NOT NULL AND locked_until > NOW(3)) AS is_locked
       FROM users WHERE id = ? LIMIT 1`,
    [id],
  );
  return rows[0] ?? null;
}

// ---- The optional link to a person (users.person_id). No rule here: userService decides who may set it. ----

// A person of the campus that may be linked: not linked to another login (the one being edited keeps its own). Bounded; the form
// filters by typing. Employee numbers are shown so two people with one name can be told apart. The person already linked to
// this login always comes first, so it is inside the LIMIT however many people the campus has (otherwise the form showed a
// real link as "Not linked").
export async function listLinkablePersons(campusId, userId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT p.id, p.full_name,
            (SELECT e.employee_no FROM employees e WHERE e.person_id = p.id ORDER BY (e.status = 'ACTIVE') DESC, e.term_start DESC, e.id DESC LIMIT 1) AS employee_no
       FROM persons p
       LEFT JOIN users u ON u.person_id = p.id
      WHERE p.campus_id = ? AND (u.id IS NULL OR u.id = ?)
      ORDER BY (u.id = ?) DESC, p.full_name, p.id
      LIMIT 2000`,
    [campusId, userId, userId],
  );
  return rows;
}

export async function getPersonForLink(personId, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id, full_name FROM persons WHERE id = ? LIMIT 1", [personId]);
  return rows[0] ?? null;
}

// The login (if any) already linked to this person, so the service can answer in words before the UNIQUE key does.
export async function findUserLinkedToPerson(personId, conn = db) {
  const [rows] = await conn.execute("SELECT id, username FROM users WHERE person_id = ? LIMIT 1", [personId]);
  return rows[0] ?? null;
}

export async function setPersonLink(id, personId, updatedBy, conn = db) {
  await conn.execute("UPDATE users SET person_id = ?, updated_by = ? WHERE id = ?", [personId, updatedBy, id]);
}

export async function insertUser(u, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO users (username, email, mobile, gender, display_name, password_hash, status, must_change_password, mfa_required, mfa_disabled, otp_enabled, sensitive_access, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      u.username,
      u.email ?? null,
      u.mobile ?? null,
      u.gender ?? null,
      u.displayName,
      u.passwordHash,
      u.status ?? "ACTIVE",
      u.mustChangePassword === false ? 0 : 1,
      u.mfaRequired ? 1 : 0,
      u.mfaDisabled ? 1 : 0,
      u.otpEnabled ? 1 : 0,
      u.sensitiveAccess ? 1 : 0,
      u.createdBy,
    ],
  );
  return result.insertId;
}

// mobile / gender / otpEnabled / mfaDisabled / sensitiveAccess undefined = leave the column as it is.
export async function updateProfile(id, { displayName, email, mobile, gender, otpEnabled, mfaDisabled, sensitiveAccess }, updatedBy, conn = db) {
  const sets = ["display_name = ?", "email = ?"];
  const params = [displayName, email ?? null];
  if (mobile !== undefined) {
    sets.push("mobile = ?");
    params.push(mobile);
  }
  if (gender !== undefined) {
    sets.push("gender = ?");
    params.push(gender);
  }
  if (otpEnabled !== undefined) {
    sets.push("otp_enabled = ?");
    params.push(otpEnabled ? 1 : 0);
  }
  if (mfaDisabled !== undefined) {
    sets.push("mfa_disabled = ?");
    params.push(mfaDisabled ? 1 : 0);
  }
  if (sensitiveAccess !== undefined) {
    sets.push("sensitive_access = ?");
    params.push(sensitiveAccess ? 1 : 0);
  }
  await conn.execute(`UPDATE users SET ${sets.join(", ")}, updated_by = ? WHERE id = ?`, [...params, updatedBy, id]);
}

export async function findPhotoFileName(id, conn = db) {
  const [rows] = await conn.execute("SELECT photo_file_name FROM users WHERE id = ?", [id]);
  return rows[0]?.photo_file_name ?? null;
}

export async function findGender(id, conn = db) {
  const [rows] = await conn.execute("SELECT gender FROM users WHERE id = ?", [id]);
  return rows[0]?.gender ?? null;
}

export async function setPhotoFileName(id, fileName, updatedBy, conn = db) {
  await conn.execute("UPDATE users SET photo_file_name = ?, updated_by = ? WHERE id = ?", [fileName, updatedBy, id]);
}

// Re-activating clears the failure counter and any temporary lock.
export async function setStatus(id, status, updatedBy, conn = db) {
  await conn.execute(
    `UPDATE users
        SET status = ?, updated_by = ?,
            failed_login_count = IF(? = 'ACTIVE', 0, failed_login_count),
            locked_until = IF(? = 'ACTIVE', NULL, locked_until)
      WHERE id = ?`,
    [status, updatedBy, status, status, id],
  );
}

// Administrator-set temporary password: the user must change it at next sign-in. Clears failures and a temporary lock.
export async function setTemporaryPassword(id, passwordHash, updatedBy, conn = db) {
  await conn.execute(
    `UPDATE users
        SET password_hash = ?, password_changed_at = NOW(3), must_change_password = 1,
            failed_login_count = 0, locked_until = NULL, updated_by = ?
      WHERE id = ?`,
    [passwordHash, updatedBy, id],
  );
}

export async function listAssignments(userId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, a.role_id, r.code AS role_code, r.name AS role_name,
            a.campus_id, p.code AS campus_code, p.name AS campus_name,
            a.scope_type, a.scope_id,
            CASE a.scope_type WHEN 'ORGANIZATION' THEN o.name WHEN 'DEPARTMENT' THEN d.name END AS scope_name
       FROM user_role_assignments a
       JOIN roles r ON r.id = a.role_id
       JOIN campuses p ON p.id = a.campus_id
       LEFT JOIN organizations o ON a.scope_type = 'ORGANIZATION' AND o.id = a.scope_id
       LEFT JOIN departments d ON a.scope_type = 'DEPARTMENT' AND d.id = a.scope_id
      WHERE a.user_id = ?
      ORDER BY p.code, FIELD(a.scope_type, 'CAMPUS', 'ORGANIZATION', 'DEPARTMENT', 'SELF'), r.name`,
    [userId],
  );
  return rows;
}

export async function getAssignment(id, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, a.user_id, a.role_id, a.campus_id, a.scope_type, a.scope_id, r.code AS role_code, p.code AS campus_code
       FROM user_role_assignments a
       JOIN roles r ON r.id = a.role_id
       JOIN campuses p ON p.id = a.campus_id
      WHERE a.id = ? LIMIT 1`,
    [id],
  );
  return rows[0] ?? null;
}

// scopeType defaults to CAMPUS (the whole campus); ORGANIZATION / DEPARTMENT need a scopeId, SELF and CAMPUS must not have one.
export async function insertAssignment({ userId, roleId, campusId, scopeType = "CAMPUS", scopeId = null, assignedBy }, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO user_role_assignments (user_id, role_id, campus_id, scope_type, scope_id, assigned_by) VALUES (?, ?, ?, ?, ?, ?)",
    [userId, roleId, campusId, scopeType, scopeId, assignedBy],
  );
  return result.insertId;
}

export async function deleteAssignment(id, conn = db) {
  await conn.execute("DELETE FROM user_role_assignments WHERE id = ?", [id]);
}

// Lock-out guard: CAMPUS-wide SUPER_ADMIN assignments held by ACTIVE users (a scoped one is not a real Super
// Administrator), optionally ignoring one assignment or every assignment of one user.
export async function countActiveSuperAdminAssignments(
  { excludeAssignmentId = null, excludeUserId = null } = {},
  conn = db,
) {
  const [rows] = await conn.execute(
    `SELECT COUNT(*) AS n
       FROM user_role_assignments a
       JOIN roles r ON r.id = a.role_id AND r.code = 'SUPER_ADMIN' AND r.is_active = 1
       JOIN users u ON u.id = a.user_id AND u.status = 'ACTIVE'
      WHERE a.scope_type = 'CAMPUS' AND (? IS NULL OR a.id <> ?) AND (? IS NULL OR a.user_id <> ?)`,
    [excludeAssignmentId, excludeAssignmentId, excludeUserId, excludeUserId],
  );
  return Number(rows[0].n);
}

export async function listActiveCampuses(conn = db) {
  const [rows] = await conn.execute(
    "SELECT id, code, name FROM campuses WHERE is_active = 1 ORDER BY name",
  );
  return rows;
}

// Active organizations of a campus, and active departments inside them: what an assignment's scope can point at.
export async function listActiveOrganizations(campusId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT id, code, name FROM organizations WHERE campus_id = ? AND is_active = 1 ORDER BY id",
    [campusId],
  );
  return rows;
}

export async function listActiveDepartments(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT d.id, d.code, d.name, d.organization_id, o.name AS organization_name
       FROM departments d
       JOIN organizations o ON o.id = d.organization_id AND o.campus_id = ? AND o.is_active = 1
      WHERE d.is_active = 1
      ORDER BY o.id, d.name`,
    [campusId],
  );
  return rows;
}

// id -> username for a set of users (to label who requested a BIS fetch; the analytics database cannot join users).
export async function findUsernames(ids, conn = db) {
  if (ids.length === 0) return new Map();
  const [rows] = await conn.query("SELECT id, username FROM users WHERE id IN (?)", [ids]);
  return new Map(rows.map((row) => [Number(row.id), row.username]));
}
