import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. One-time codes for the Document gate, and the session's "unlocked until" time.
// All time comparisons use the database clock (NOW(3)), never the application server's.

// The newest challenge for this session and purpose (and file, for DOC_FILE), with its age and liveness.
export async function findLatest({ sessionId, purpose, fileId = null }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT id, user_id, code_hash, attempts, verified_at, used_at,
            TIMESTAMPDIFF(SECOND, created_at, NOW(3)) AS age_seconds,
            (expires_at > NOW(3)) AS is_live
       FROM document_otp_challenges
      WHERE session_id = ? AND purpose = ? AND file_id <=> ?
      ORDER BY id DESC
      LIMIT 1`,
    [sessionId, purpose, fileId],
  );
  return rows[0] ?? null;
}

// A new code replaces any earlier unused one for the same session, purpose and file.
export async function invalidateOpen({ sessionId, purpose, fileId = null }, conn = db) {
  await conn.execute(
    "UPDATE document_otp_challenges SET used_at = NOW(3) WHERE session_id = ? AND purpose = ? AND file_id <=> ? AND used_at IS NULL",
    [sessionId, purpose, fileId],
  );
}

export async function insertChallenge({ userId, sessionId, purpose, fileId = null, codeHash, ttlSeconds, verified = false }, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO document_otp_challenges (user_id, session_id, purpose, file_id, code_hash, expires_at, verified_at)
     VALUES (?, ?, ?, ?, ?, DATE_ADD(NOW(3), INTERVAL ? SECOND), ${verified ? "NOW(3)" : "NULL"})`,
    [userId, sessionId, purpose, fileId, codeHash, ttlSeconds],
  );
  return result.insertId;
}

export async function deleteChallenge(id, conn = db) {
  await conn.execute("DELETE FROM document_otp_challenges WHERE id = ? AND used_at IS NULL AND verified_at IS NULL", [id]);
}

export async function countAttempt(id, conn = db) {
  await conn.execute("UPDATE document_otp_challenges SET attempts = attempts + 1 WHERE id = ?", [id]);
}

// Unlock codes are consumed at once; only one concurrent submission can flip used_at from NULL.
export async function markUsed(id, conn = db) {
  const [result] = await conn.execute("UPDATE document_otp_challenges SET used_at = NOW(3) WHERE id = ? AND used_at IS NULL", [id]);
  return result.affectedRows === 1;
}

// A file code is first verified (the user typed it correctly) and only later consumed by the open itself.
export async function markVerified(id, conn = db) {
  const [result] = await conn.execute(
    "UPDATE document_otp_challenges SET verified_at = NOW(3) WHERE id = ? AND used_at IS NULL AND verified_at IS NULL",
    [id],
  );
  return result.affectedRows === 1;
}

// Single use, bound to the session and the file: exactly one caller gets `true` for one verified code.
export async function consumeVerifiedFileCode({ sessionId, fileId }, conn = db) {
  const [result] = await conn.execute(
    `UPDATE document_otp_challenges
        SET used_at = NOW(3)
      WHERE session_id = ? AND purpose = 'DOC_FILE' AND file_id = ?
        AND verified_at IS NOT NULL AND used_at IS NULL AND expires_at > NOW(3)
      ORDER BY id DESC
      LIMIT 1`,
    [sessionId, fileId],
  );
  return result.affectedRows === 1;
}

export async function setUnlockedUntil({ sessionId, minutes }, conn = db) {
  await conn.execute("UPDATE user_sessions SET doc_unlocked_until = DATE_ADD(NOW(3), INTERVAL ? MINUTE) WHERE id = ?", [minutes, sessionId]);
}

export async function clearUnlocked(sessionId, conn = db) {
  await conn.execute("UPDATE user_sessions SET doc_unlocked_until = NULL WHERE id = ?", [sessionId]);
}
