import "server-only";
import { db } from "@/lib/db/mysql";
import { logger } from "@/lib/logger";

// Work to do once a transaction has COMMITTED (e-mail after a notification, AW4): registered with afterCommit(conn, fn) by code
// running inside withTransaction. Run best effort after the commit, never awaited by the caller's result and never able to fail
// it; dropped on rollback. A connection that is not one of withTransaction's (a test double) simply never runs them.
const pending = new WeakMap();

export function afterCommit(conn, fn) {
  if (!conn || typeof conn !== "object") return;
  const list = pending.get(conn);
  if (list) list.push(fn);
  else pending.set(conn, [fn]);
}

function runAfterCommit(conn) {
  const list = pending.get(conn);
  pending.delete(conn);
  for (const fn of list ?? []) {
    Promise.resolve()
      .then(fn)
      .catch((error) => logger.error("After-commit task failed", { error }));
  }
}

// Runs callback(conn) in one DB transaction; commits on success, rolls back on any throw.
// Repositories take `conn` as their executor so every step shares the same transaction.
export async function withTransaction(callback) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const result = await callback(conn);
    await conn.commit();
    runAfterCommit(conn);
    return result;
  } catch (error) {
    pending.delete(conn);
    try {
      await conn.rollback();
    } catch {
      // rollback failure must not mask the original error
    }
    throw error;
  } finally {
    conn.release();
  }
}
