import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. SMS OTP challenges: one live code per half-signed-in session.

export async function findMobileAndFlag(userId, conn = db) {
  const [rows] = await conn.execute("SELECT mobile, otp_enabled FROM users WHERE id = ?", [userId]);
  return rows[0] ?? null;
}

// The newest challenge for a session, with how long ago it was sent (for the resend cooldown) and whether it is
// still inside its lifetime.
export async function findLatest(sessionId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT id, user_id, code_hash, attempts, used_at,
            TIMESTAMPDIFF(SECOND, created_at, NOW(3)) AS age_seconds,
            (expires_at > NOW(3)) AS is_live
       FROM user_otp_challenges
      WHERE session_id = ?
      ORDER BY id DESC
      LIMIT 1`,
    [sessionId],
  );
  return rows[0] ?? null;
}

// A new code replaces any earlier unused one for the session.
export async function invalidateOpen(sessionId, conn = db) {
  await conn.execute("UPDATE user_otp_challenges SET used_at = NOW(3) WHERE session_id = ? AND used_at IS NULL", [sessionId]);
}

export async function insertChallenge({ userId, sessionId, codeHash, ttlSeconds }, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO user_otp_challenges (user_id, session_id, code_hash, expires_at)
     VALUES (?, ?, ?, DATE_ADD(NOW(3), INTERVAL ? SECOND))`,
    [userId, sessionId, codeHash, ttlSeconds],
  );
  return result.insertId;
}

export async function deleteChallenge(id, conn = db) {
  await conn.execute("DELETE FROM user_otp_challenges WHERE id = ? AND used_at IS NULL", [id]);
}

export async function countAttempt(id, conn = db) {
  await conn.execute("UPDATE user_otp_challenges SET attempts = attempts + 1 WHERE id = ?", [id]);
}

// Single use: only one concurrent submission can flip used_at from NULL.
export async function markUsed(id, conn = db) {
  const [result] = await conn.execute("UPDATE user_otp_challenges SET used_at = NOW(3) WHERE id = ? AND used_at IS NULL", [id]);
  return result.affectedRows === 1;
}
