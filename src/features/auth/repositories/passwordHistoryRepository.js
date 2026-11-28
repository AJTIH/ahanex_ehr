import "server-only";
import { db } from "@/lib/db/mysql";

export async function insert(userId, passwordHash, conn = db) {
  await conn.execute("INSERT INTO password_history (user_id, password_hash) VALUES (?, ?)", [userId, passwordHash]);
}

// Newest first. LIMIT is inlined (a validated integer) because mysql2 prepared statements reject a bound LIMIT.
export async function recentHashes(userId, depth, conn = db) {
  const limit = Math.max(0, Math.trunc(Number(depth)) || 0);
  const [rows] = await conn.execute(
    `SELECT password_hash FROM password_history WHERE user_id = ? ORDER BY id DESC LIMIT ${limit}`,
    [userId],
  );
  return rows.map((row) => row.password_hash);
}
