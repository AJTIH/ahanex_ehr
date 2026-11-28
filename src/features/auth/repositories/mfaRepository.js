import "server-only";
import { db } from "@/lib/db/mysql";

export async function findMfa(userId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT user_id, secret_enc, enabled_at, last_used_step FROM user_mfa WHERE user_id = ?",
    [userId],
  );
  return rows[0] ?? null;
}

export async function insertPendingMfa(userId, secretEnc, conn = db) {
  await conn.execute("INSERT INTO user_mfa (user_id, secret_enc) VALUES (?, ?)", [userId, secretEnc]);
}

export async function enableMfa(userId, step, conn = db) {
  await conn.execute("UPDATE user_mfa SET enabled_at = NOW(3), last_used_step = ? WHERE user_id = ?", [step, userId]);
}

// Atomic replay guard: only a step strictly newer than the last accepted one is stored (1 row), so
// two concurrent submissions of the same code cannot both succeed.
export async function advanceLastUsedStep(userId, step, conn = db) {
  const [result] = await conn.execute(
    "UPDATE user_mfa SET last_used_step = ? WHERE user_id = ? AND (last_used_step IS NULL OR last_used_step < ?)",
    [step, userId, step],
  );
  return result.affectedRows === 1;
}

export async function replaceRecoveryCodes(userId, hashes, conn = db) {
  await conn.execute("DELETE FROM user_mfa_recovery_codes WHERE user_id = ?", [userId]);
  for (const hash of hashes) {
    await conn.execute("INSERT INTO user_mfa_recovery_codes (user_id, code_hash) VALUES (?, ?)", [userId, hash]);
  }
}

export async function consumeRecoveryCode(userId, hash, conn = db) {
  const [result] = await conn.execute(
    "UPDATE user_mfa_recovery_codes SET used_at = NOW(3) WHERE user_id = ? AND code_hash = ? AND used_at IS NULL",
    [userId, hash],
  );
  return result.affectedRows === 1;
}

export async function deleteMfa(userId, conn = db) {
  await conn.execute("DELETE FROM user_mfa_recovery_codes WHERE user_id = ?", [userId]);
  await conn.execute("DELETE FROM user_mfa WHERE user_id = ?", [userId]);
}
