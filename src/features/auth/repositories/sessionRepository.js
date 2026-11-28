import "server-only";
import { db } from "@/lib/db/mysql";

export async function insertSession(s, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO user_sessions
       (user_id, token_hash, active_campus_id, ip_address, user_agent, idle_expires_at, absolute_expires_at)
     VALUES (?, ?, ?, ?, ?, DATE_ADD(NOW(3), INTERVAL ? MINUTE), DATE_ADD(NOW(3), INTERVAL ? HOUR))`,
    [s.userId, s.tokenHash, s.activeCampusId ?? null, s.ip, s.userAgent, s.idleMinutes, s.absoluteHours],
  );
  return result.insertId;
}

// Valid = not revoked, within both expiries, and the owner is still ACTIVE.
export async function findValidByTokenHash(tokenHash, conn = db) {
  const [rows] = await conn.execute(
    `SELECT s.id AS session_id, s.user_id, s.active_campus_id,
            s.mfa_verified_at, s.doc_unlocked_until, (s.doc_unlocked_until > NOW(3)) AS doc_unlocked, s.doc_unlocked_until,
            (s.doc_unlocked_until > NOW(3)) AS doc_unlocked,
            (s.last_seen_at < DATE_SUB(NOW(3), INTERVAL 60 SECOND)) AS needs_touch,
            u.username, u.email, u.display_name, u.person_id, u.must_change_password, u.mfa_required, u.mfa_disabled, u.otp_enabled, u.sensitive_access
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
        AND s.revoked_at IS NULL
        AND s.idle_expires_at > NOW(3)
        AND s.absolute_expires_at > NOW(3)
        AND u.status = 'ACTIVE'
      LIMIT 1`,
    [tokenHash],
  );
  return rows[0] ?? null;
}

// Slide the idle window, but never past the absolute limit.
export async function touch(sessionId, idleMinutes, conn = db) {
  await conn.execute(
    `UPDATE user_sessions
        SET last_seen_at = NOW(3),
            idle_expires_at = LEAST(DATE_ADD(NOW(3), INTERVAL ? MINUTE), absolute_expires_at)
      WHERE id = ? AND revoked_at IS NULL`,
    [idleMinutes, sessionId],
  );
}

export async function markMfaVerified(sessionId, conn = db) {
  await conn.execute("UPDATE user_sessions SET mfa_verified_at = NOW(3) WHERE id = ?", [sessionId]);
}

// A user's own live sessions, most recently used first (for the "Active sessions" screen).
export async function listActiveForUser(userId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT id, created_at, last_seen_at, ip_address, user_agent
       FROM user_sessions
      WHERE user_id = ? AND revoked_at IS NULL
        AND idle_expires_at > NOW(3) AND absolute_expires_at > NOW(3)
      ORDER BY last_seen_at DESC`,
    [userId],
  );
  return rows;
}

export async function getOwnerId(sessionId, conn = db) {
  const [rows] = await conn.execute("SELECT user_id FROM user_sessions WHERE id = ?", [sessionId]);
  return rows[0] ? Number(rows[0].user_id) : null;
}

export async function setActiveCampus(sessionId, campusId, conn = db) {
  await conn.execute("UPDATE user_sessions SET active_campus_id = ? WHERE id = ?", [campusId, sessionId]);
}

export async function revokeById(sessionId, reason, conn = db) {
  await conn.execute(
    "UPDATE user_sessions SET revoked_at = NOW(3), revoked_reason = ? WHERE id = ? AND revoked_at IS NULL",
    [reason, sessionId],
  );
}

// Revokes every active session of a user, optionally keeping one (change-password keeps the current).
export async function revokeAllForUser(userId, reason, exceptSessionId = null, conn = db) {
  const [result] = await conn.execute(
    `UPDATE user_sessions SET revoked_at = NOW(3), revoked_reason = ?
      WHERE user_id = ? AND revoked_at IS NULL AND (? IS NULL OR id <> ?)`,
    [reason, userId, exceptSessionId, exceptSessionId],
  );
  return result.affectedRows;
}
