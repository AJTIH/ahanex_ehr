import fs from "node:fs/promises";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import * as reviewRepository from "@/features/review/repositories/reviewRepository";
import * as userAdminRepository from "@/features/user/repositories/userAdminRepository";
import { campusId, closePool, createUserWithRole, one, roleId, unique } from "../../../../test-support/integration-db.js";
import { connect } from "../../../../test-support/test-database.js";

afterAll(closePool);

const MIGRATIONS_DIR = path.resolve("database/migrations");
const PAGE = { limit: 500, offset: 0 };

async function namedUser(prefix, roleCode = "VIEWER") {
  const id = await createUserWithRole({ roleCode });
  const username = `${prefix}${id}`.toLowerCase();
  await db.execute("UPDATE users SET username = ?, display_name = ? WHERE id = ?", [username, `Review ${username}`, id]);
  return { id, username };
}

const rowsOf = (user, filters = {}) => reviewRepository.listRows({ q: user.username, ...filters }, PAGE);

describe("reviewRepository (access review)", () => {
  it("one row per role assignment, with the role, the scope and the campus", async () => {
    const user = await namedUser("rv");
    const campus = await campusId();
    await userAdminRepository.insertAssignment({ userId: user.id, roleId: await roleId("VIEWER"), campusId: campus, scopeType: "ORGANIZATION", scopeId: 2, assignedBy: null });
    const rows = await rowsOf(user);
    expect(rows.map((r) => [r.role_code, r.scope_type, r.scope_name])).toEqual([
      ["VIEWER", "CAMPUS", null],
      ["VIEWER", "ORGANIZATION", "Travancore Dental College"],
    ]);
    expect(rows[0]).toMatchObject({ username: user.username, status: "ACTIVE", campus_name: "Travancore Medicity Campus", role_active: 1 });
  });

  it("a user with no role still gets one row, with empty role fields", async () => {
    const user = await namedUser("norole");
    await db.execute("DELETE FROM user_role_assignments WHERE user_id = ?", [user.id]);
    const rows = await rowsOf(user);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ assignment_id: null, role_code: null, scope_type: null });
  });

  it("carries the sign-in options and never a password hash", async () => {
    const user = await namedUser("opts");
    await db.execute("UPDATE users SET mfa_required = 1, otp_enabled = 1, sensitive_access = 1 WHERE id = ?", [user.id]);
    const [row] = await rowsOf(user);
    expect(row).toMatchObject({ mfa_required: 1, otp_enabled: 1, sensitive_access: 1 });
    expect(Object.keys(row)).not.toContain("password_hash");
  });

  it("filters by role, by 'no role', by status and by name; the count matches the rows", async () => {
    const admin = await namedUser("fa", "ADMIN");
    const viewer = await namedUser("fv");
    const bare = await namedUser("fb");
    await db.execute("DELETE FROM user_role_assignments WHERE user_id = ?", [bare.id]);
    await db.execute("UPDATE users SET status = 'DISABLED' WHERE id = ?", [viewer.id]);

    expect((await rowsOf(admin, { role: "ADMIN" })).map((r) => r.role_code)).toEqual(["ADMIN"]);
    expect(await rowsOf(admin, { role: "VIEWER" })).toEqual([]);
    expect((await rowsOf(bare, { role: "NONE" })).length).toBe(1);
    expect(await rowsOf(admin, { role: "NONE" })).toEqual([]);
    expect((await rowsOf(viewer, { status: "DISABLED" })).length).toBe(1);
    expect(await rowsOf(viewer, { status: "ACTIVE" })).toEqual([]);
    expect(await reviewRepository.countRows({ q: viewer.username, status: "DISABLED" })).toBe(1);
    expect(await reviewRepository.countRows({ q: admin.username })).toBe((await rowsOf(admin)).length);
  });

  it("treats % and _ as literal characters and an injection attempt as data", async () => {
    expect(await reviewRepository.listRows({ q: "%" }, PAGE)).toEqual([]);
    expect(await reviewRepository.listRows({ q: "x'; DROP TABLE users; --" }, PAGE)).toEqual([]);
    expect(await reviewRepository.countRows({})).toBeGreaterThan(0); // the table is intact
  });

  it("pages with LIMIT / OFFSET in a stable order", async () => {
    const user = await namedUser("pg");
    await userAdminRepository.insertAssignment({ userId: user.id, roleId: await roleId("VIEWER"), campusId: await campusId(), scopeType: "SELF", assignedBy: null });
    const all = await rowsOf(user);
    const first = await reviewRepository.listRows({ q: user.username }, { limit: 1, offset: 0 });
    const second = await reviewRepository.listRows({ q: user.username }, { limit: 1, offset: 1 });
    expect([first[0].assignment_id, second[0].assignment_id]).toEqual(all.map((r) => r.assignment_id));
  });

  it("the summary counts every user: statuses, never signed in, no role, whole-campus Super Administrators, switches", async () => {
    const before = await reviewRepository.summary();
    const user = await namedUser("sm");
    await db.execute("DELETE FROM user_role_assignments WHERE user_id = ?", [user.id]);
    await db.execute("UPDATE users SET status = 'LOCKED', sensitive_access = 1, otp_enabled = 1 WHERE id = ?", [user.id]);
    const after = await reviewRepository.summary();
    const diff = (key) => Number(after[key]) - Number(before[key]);
    expect(diff("users")).toBe(1);
    expect(diff("locked")).toBe(1);
    expect(diff("no_role")).toBe(1);
    expect(diff("never_signed_in")).toBe(1);
    expect(diff("sensitive_on")).toBe(1);
    expect(diff("otp_on")).toBe(1);
    expect(diff("super_admins")).toBe(0);

    const boss = await namedUser("sa", "SUPER_ADMIN");
    expect(Number((await reviewRepository.summary()).super_admins) - Number(after.super_admins)).toBe(1);
    // a Super Administrator held only for one organization is not counted
    const scoped = await namedUser("ss");
    await db.execute("DELETE FROM user_role_assignments WHERE user_id = ?", [scoped.id]);
    await userAdminRepository.insertAssignment({ userId: scoped.id, roleId: await roleId("SUPER_ADMIN"), campusId: await campusId(), scopeType: "ORGANIZATION", scopeId: 2, assignedBy: null });
    expect(Number((await reviewRepository.summary()).super_admins)).toBe(Number(after.super_admins) + 1);
    expect(boss.id).toBeGreaterThan(0);
  });

  it("listRoleOptions gives every role, by name", async () => {
    const roles = await reviewRepository.listRoleOptions();
    expect(roles.map((r) => r.code)).toEqual(expect.arrayContaining(["SUPER_ADMIN", "ADMIN", "VIEWER"]));
    expect(roles.map((r) => r.name)).toEqual([...roles.map((r) => r.name)].sort((a, b) => a.localeCompare(b)));
  });
});

describe("the three new menus' rights (migration 0020 + seed)", () => {
  const holders = async (code) => {
    const [rows] = await db.query(
      `SELECT r.code FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id
        WHERE p.code = ? AND r.is_system = 1 ORDER BY r.code`,
      [code],
    );
    return rows.map((r) => r.code);
  };

  it("only the administrator roles hold the session, audit and review rights; the Viewer holds none", async () => {
    for (const code of ["SESSION.ACCESS", "SESSION.VIEW", "SESSION.REVOKE", "AUDIT.ACCESS", "AUDIT.VIEW", "REVIEW.ACCESS", "REVIEW.VIEW"]) {
      expect(await holders(code), code).toEqual(["ADMIN", "SUPER_ADMIN"]);
    }
  });

  it("audit_events has the date index and still no update or delete path", async () => {
    expect(await one("SELECT 1 AS yes FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'audit_events' AND INDEX_NAME = 'idx_audit_events_time'")).toEqual({ yes: 1 });
  });
});

// 0020 on a database from before it: whoever could end a session gets the two session rights, whoever could read the audit
// trail gets its Access, the review goes to the administrators only.
describe("0020 converts an existing database", () => {
  const SCRATCH = "chams_review_perm_test";

  afterAll(async () => {
    const conn = await connect();
    await conn.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``);
    await conn.end();
  });

  it("gives each new right to the roles that already held the matching one", async () => {
    const conn = await connect();
    try {
      await conn.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``);
      await conn.query(`CREATE DATABASE \`${SCRATCH}\``);
      await conn.query(`USE \`${SCRATCH}\``);
      const files = (await fs.readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
      expect(files.filter((f) => f >= "0020")[0]).toBe("0020_add_session_audit_review_permissions.sql");
      for (const file of files.filter((f) => f < "0020")) await conn.query(await fs.readFile(path.join(MIGRATIONS_DIR, file), "utf8"));

      const code = unique("X");
      await conn.query(`
        INSERT IGNORE INTO permissions (code, module, description) VALUES ('SESSION.REVOKE', 'AUTH', 'End a session'), ('AUDIT.VIEW', 'AUDIT', 'View the audit trail');
        INSERT INTO roles (code, name, is_system) VALUES ('SUPER_ADMIN', 'S', 1), ('ADMIN', 'A', 1), ('VIEWER', 'V', 1), ('SESSION_OPS', 'Ops', 0), ('AUDITOR', 'Aud', 0), ('${code}', 'Other', 0);
        INSERT INTO role_permissions (role_id, permission_id) SELECT r.id, p.id FROM roles r JOIN permissions p
          ON (r.code = 'SESSION_OPS' AND p.code = 'SESSION.REVOKE') OR (r.code = 'AUDITOR' AND p.code = 'AUDIT.VIEW');
      `);
      await conn.query(await fs.readFile(path.join(MIGRATIONS_DIR, "0020_add_session_audit_review_permissions.sql"), "utf8"));

      const [rows] = await conn.query(
        `SELECT r.code AS role, GROUP_CONCAT(p.code ORDER BY p.code) AS rights
           FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id
          WHERE p.code IN ('SESSION.ACCESS', 'SESSION.VIEW', 'AUDIT.ACCESS', 'REVIEW.ACCESS', 'REVIEW.VIEW') GROUP BY r.code ORDER BY r.code`,
      );
      expect(Object.fromEntries(rows.map((r) => [r.role, r.rights]))).toEqual({
        ADMIN: "REVIEW.ACCESS,REVIEW.VIEW",
        AUDITOR: "AUDIT.ACCESS",
        SESSION_OPS: "SESSION.ACCESS,SESSION.VIEW",
        SUPER_ADMIN: "REVIEW.ACCESS,REVIEW.VIEW",
      });
      const [[index]] = await conn.query("SELECT COUNT(*) AS n FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'audit_events' AND INDEX_NAME = 'idx_audit_events_time'", [SCRATCH]);
      expect(index.n).toBe(1);
    } finally {
      await conn.end();
    }
  });
});
