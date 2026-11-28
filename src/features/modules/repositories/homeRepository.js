import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only — read-only queries behind the module picker's side panel.

export async function findRoleNames(userId, campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT r.name
       FROM user_role_assignments a
       JOIN roles r ON r.id = a.role_id AND r.is_active = 1
      WHERE a.user_id = ? AND a.campus_id = ?
      ORDER BY r.name`,
    [userId, campusId],
  );
  return rows.map((row) => row.name);
}

// The sign-in before the current one (the newest LOGIN_SUCCESS is this session's own).
export async function findPreviousSignIn(userId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT event_time FROM audit_events
      WHERE actor_user_id = ? AND event_type = 'LOGIN_SUCCESS'
      ORDER BY event_time DESC LIMIT 1 OFFSET 1`,
    [userId],
  );
  return rows[0]?.event_time ?? null;
}

// Optional gender the administrator recorded (MALE / FEMALE / null) — picks the placeholder portrait.
export async function findGender(userId, conn = db) {
  const [rows] = await conn.execute("SELECT gender FROM users WHERE id = ?", [userId]);
  return rows[0]?.gender ?? null;
}
