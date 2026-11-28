import "server-only";
import { db } from "@/lib/db/mysql";

// Counts one hit in a fixed window and returns { hits, retryAfter } (seconds until the window ends).
// The upsert is a single statement, so concurrent requests cannot lose increments.
export async function hit(scope, keyHash, windowSeconds, conn = db) {
  await conn.execute(
    `INSERT INTO rate_limits (scope, key_hash, window_start, hit_count)
     VALUES (?, ?, NOW(3), 1)
     ON DUPLICATE KEY UPDATE
       hit_count = IF(window_start < DATE_SUB(NOW(3), INTERVAL ? SECOND), 1, hit_count + 1),
       window_start = IF(window_start < DATE_SUB(NOW(3), INTERVAL ? SECOND), NOW(3), window_start)`,
    [scope, keyHash, windowSeconds, windowSeconds],
  );
  const [rows] = await conn.execute(
    `SELECT hit_count,
            GREATEST(1, TIMESTAMPDIFF(SECOND, NOW(3), DATE_ADD(window_start, INTERVAL ? SECOND))) AS retry_after
       FROM rate_limits WHERE scope = ? AND key_hash = ?`,
    [windowSeconds, scope, keyHash],
  );
  return { hits: Number(rows[0].hit_count), retryAfter: Number(rows[0].retry_after) };
}

export async function reset(scope, keyHash, conn = db) {
  await conn.execute("DELETE FROM rate_limits WHERE scope = ? AND key_hash = ?", [scope, keyHash]);
}
