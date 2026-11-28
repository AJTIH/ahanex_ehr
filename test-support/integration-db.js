// Helpers for integration tests. They run against the throwaway test database (DB_NAME is pointed at it
// by vitest.integration.config.mjs), through the app's own pool so the real repositories are exercised.
import { db } from "@/lib/db/mysql";

let counter = 0;
// A unique suffix so tests never collide on unique codes/usernames within one run.
export const unique = (prefix) => `${prefix}_${process.pid}_${Date.now().toString(36)}_${++counter}`.toUpperCase();

export async function one(sql, params = []) {
  const [rows] = await db.query(sql, params);
  return rows[0] ?? null;
}

export async function campusId(code = "TMC") {
  return Number((await one("SELECT id FROM campuses WHERE code = ?", [code])).id);
}

export async function roleId(code) {
  return Number((await one("SELECT id FROM roles WHERE code = ?", [code])).id);
}

// A user with one role at one campus. Returns the new user id.
export async function createUserWithRole({ roleCode, campus, status = "ACTIVE" }) {
  const username = unique("it_user").toLowerCase();
  const [result] = await db.execute(
    "INSERT INTO users (username, display_name, password_hash, status) VALUES (?, ?, 'x', ?)",
    [username, username, status],
  );
  await db.execute("INSERT INTO user_role_assignments (user_id, role_id, campus_id) VALUES (?, ?, ?)", [
    result.insertId,
    await roleId(roleCode),
    campus ?? (await campusId()),
  ]);
  return Number(result.insertId);
}

// An active login that the approval engine counts as a person of the campus (it holds a role there), for the people who approve in a test: a user with no
// role and no linked person is skipped as an approver ("nobody can act on this step"). The role is a plain one with only CAMPUS.ACCESS, so it grants no
// right the test is not checking. Returns the new user id.
export async function createApproverUser(label, campus) {
  const campusKey = campus ?? (await campusId());
  let role = await one("SELECT id FROM roles WHERE code = ?", ["IT_APPROVER"]);
  if (!role) {
    await db.execute("INSERT IGNORE INTO roles (code, name, is_system) VALUES (?, ?, 0)", ["IT_APPROVER", "Integration test approver"]);
    role = await one("SELECT id FROM roles WHERE code = ?", ["IT_APPROVER"]);
    await db.execute("INSERT IGNORE INTO role_permissions (role_id, permission_id) SELECT ?, p.id FROM permissions p WHERE p.code = ?", [role.id, "CAMPUS.ACCESS"]);
  }
  const [result] = await db.execute("INSERT INTO users (username, display_name, password_hash, status) VALUES (?, ?, 'x', 'ACTIVE')", [unique(label).toLowerCase(), label]);
  await db.execute("INSERT INTO user_role_assignments (user_id, role_id, campus_id) VALUES (?, ?, ?)", [result.insertId, role.id, campusKey]);
  return Number(result.insertId);
}

// Ends the pool so Vitest can exit; the next file builds a fresh one.
export async function closePool() {
  await db.end();
  delete globalThis.__iasDbPool;
}
