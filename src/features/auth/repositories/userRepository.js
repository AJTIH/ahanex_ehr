import "server-only";
import { db } from "@/lib/db/mysql";

const AUTH_COLUMNS = `id, username, email, display_name, password_hash, status,
  failed_login_count, must_change_password, mfa_required, mfa_disabled, otp_enabled,
  (locked_until IS NOT NULL AND locked_until > NOW(3)) AS is_locked`;

// Login identifier may be the username or the email address.
export async function findByLogin(identifier, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${AUTH_COLUMNS} FROM users WHERE username = ? OR email = ? LIMIT 1`,
    [identifier, identifier],
  );
  return rows[0] ?? null;
}

export async function findActiveByEmail(email, conn = db) {
  const [rows] = await conn.execute(
    `SELECT id, username, email, display_name FROM users WHERE email = ? AND status = 'ACTIVE' LIMIT 1`,
    [email],
  );
  return rows[0] ?? null;
}

export async function findAuthById(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${AUTH_COLUMNS} FROM users WHERE id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

// Returns the new failure count; sets a temporary lock once `maxFailures` is reached.
// MySQL evaluates SET assignments left to right, so locked_until already sees the incremented count.
export async function recordFailedLogin(id, maxFailures, lockMinutes, conn = db) {
  await conn.execute(
    `UPDATE users
        SET failed_login_count = failed_login_count + 1,
            locked_until = IF(failed_login_count >= ?, DATE_ADD(NOW(3), INTERVAL ? MINUTE), locked_until)
      WHERE id = ?`,
    [maxFailures, lockMinutes, id],
  );
  const [rows] = await conn.execute("SELECT failed_login_count FROM users WHERE id = ?", [id]);
  return rows[0]?.failed_login_count ?? 0;
}

export async function recordSuccessfulLogin(id, conn = db) {
  await conn.execute(
    "UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = NOW(3) WHERE id = ?",
    [id],
  );
}

// Silent re-hash (stronger parameters): the password itself is unchanged, so no password-age,
// forced-change or lock state is touched.
export async function updatePasswordHash(id, passwordHash, conn = db) {
  await conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", [passwordHash, id]);
}

export async function updatePassword(id, passwordHash, conn = db) {
  await conn.execute(
    `UPDATE users
        SET password_hash = ?, password_changed_at = NOW(3), must_change_password = 0,
            failed_login_count = 0, locked_until = NULL
      WHERE id = ?`,
    [passwordHash, id],
  );
}
