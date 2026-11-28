import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. Everyone's live sessions for the administrator's list. A session is live when it is not revoked and inside
// both its idle and absolute expiry (the same rule the sign-in check uses). Token hashes are never selected.
const LIVE = `s.revoked_at IS NULL AND s.idle_expires_at > NOW(3) AND s.absolute_expires_at > NOW(3)`;

function filter(search) {
  if (!search) return { sql: "", params: [] };
  const like = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
  return { sql: " AND (u.username LIKE ? OR u.display_name LIKE ?)", params: [like, like] };
}

// limit / offset are integers made by pageWindow(), inlined because mysql2 prepared statements reject a bound LIMIT.
export async function listLive({ search = "", limit, offset }, conn = db) {
  const { sql, params } = filter(search);
  const [rows] = await conn.execute(
    `SELECT s.id, s.user_id, u.username, u.display_name, s.ip_address, s.user_agent,
            s.created_at, s.last_seen_at, s.mfa_verified_at
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
      WHERE ${LIVE}${sql}
      ORDER BY s.last_seen_at DESC, s.id DESC
      LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    params,
  );
  return rows;
}

export async function countLive({ search = "" }, conn = db) {
  const { sql, params } = filter(search);
  const [rows] = await conn.execute(
    `SELECT COUNT(*) AS n FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE ${LIVE}${sql}`,
    params,
  );
  return Number(rows[0].n);
}

export async function getLive(id, conn = db) {
  const [rows] = await conn.execute(
    `SELECT s.id, s.user_id, u.username
       FROM user_sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = ? AND ${LIVE} LIMIT 1`,
    [id],
  );
  return rows[0] ?? null;
}
