import "server-only";
import { db } from "@/lib/db/mysql";

// Invalidate earlier unused tokens so only the newest link works.
export async function invalidateOpenTokens(userId, conn = db) {
  await conn.execute(
    "UPDATE password_reset_tokens SET used_at = NOW(3) WHERE user_id = ? AND used_at IS NULL",
    [userId],
  );
}

// purpose: RESET (the user asked for it) or INVITE (an administrator issued it).
export async function insertToken({ userId, tokenHash, minutes, ip, purpose = "RESET" }, conn = db) {
  await conn.execute(
    `INSERT INTO password_reset_tokens (user_id, token_hash, purpose, expires_at, requested_ip)
     VALUES (?, ?, ?, DATE_ADD(NOW(3), INTERVAL ? MINUTE), ?)`,
    [userId, tokenHash, purpose, minutes, ip],
  );
}

// Atomic single-use consume: only one concurrent caller can flip used_at from NULL.
// Returns the owning user id, or null if the token is unknown, used or expired.
export async function consumeToken(tokenHash, conn = db) {
  const [result] = await conn.execute(
    `UPDATE password_reset_tokens SET used_at = NOW(3)
      WHERE token_hash = ? AND used_at IS NULL AND expires_at > NOW(3)`,
    [tokenHash],
  );
  if (result.affectedRows !== 1) return null;
  const [rows] = await conn.execute(
    "SELECT user_id FROM password_reset_tokens WHERE token_hash = ?",
    [tokenHash],
  );
  return rows[0]?.user_id ?? null;
}
