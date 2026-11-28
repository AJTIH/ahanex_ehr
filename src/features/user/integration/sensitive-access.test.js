import fs from "node:fs/promises";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { findCampusWideRoleCodes } from "@/features/auth/repositories/permissionRepository";
import * as sessionRepository from "@/features/auth/repositories/sessionRepository";
import * as userAdminRepository from "@/features/user/repositories/userAdminRepository";
import { SENSITIVE_PERMISSIONS } from "@/constants/permission-catalogue";
import { campusId, closePool, createUserWithRole, one, roleId, unique } from "../../../../test-support/integration-db.js";
import { connect } from "../../../../test-support/test-database.js";

afterAll(closePool);

const MIGRATIONS_DIR = path.resolve("database/migrations");

const holders = async (code) => {
  const [rows] = await db.query(
    `SELECT r.code FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id
      WHERE p.code = ? AND r.is_system = 1 ORDER BY r.code`,
    [code],
  );
  return rows.map((r) => r.code);
};

describe("users.sensitive_access (migration 0019)", () => {
  it("is off for every user by default", async () => {
    const id = await createUserWithRole({ roleCode: "VIEWER" });
    expect(await one("SELECT sensitive_access FROM users WHERE id = ?", [id])).toEqual({ sensitive_access: 0 });
  });

  it("insertUser stores the switch and getUserDetail / listUsers read it", async () => {
    const id = await userAdminRepository.insertUser({ username: unique("sens_user").toLowerCase(), displayName: "S", passwordHash: "x", sensitiveAccess: true, createdBy: null });
    expect(await userAdminRepository.getUserDetail(id)).toMatchObject({ sensitive_access: 1 });
    expect((await userAdminRepository.listUsers()).find((u) => Number(u.id) === id)).toMatchObject({ sensitive_access: 1 });
  });

  it("updateProfile changes it only when it is given", async () => {
    const id = await userAdminRepository.insertUser({ username: unique("sens_upd").toLowerCase(), displayName: "S", passwordHash: "x", sensitiveAccess: true, createdBy: null });
    await userAdminRepository.updateProfile(id, { displayName: "Renamed", email: null }, null);
    expect(await userAdminRepository.getUserDetail(id)).toMatchObject({ display_name: "Renamed", sensitive_access: 1 });
    await userAdminRepository.updateProfile(id, { displayName: "Renamed", email: null, sensitiveAccess: false }, null);
    expect((await userAdminRepository.getUserDetail(id)).sensitive_access).toBe(0);
  });

  it("the session lookup carries the switch, so a change takes effect on the user's next request", async () => {
    const id = await userAdminRepository.insertUser({ username: unique("sens_ses").toLowerCase(), displayName: "S", passwordHash: "x", sensitiveAccess: false, createdBy: null });
    const tokenHash = `${"e".repeat(40)}${String(id).padStart(24, "0")}`.slice(0, 64);
    await db.execute(
      `INSERT INTO user_sessions (user_id, token_hash, idle_expires_at, absolute_expires_at)
       VALUES (?, ?, DATE_ADD(NOW(3), INTERVAL 30 MINUTE), DATE_ADD(NOW(3), INTERVAL 12 HOUR))`,
      [id, tokenHash],
    );
    expect(await sessionRepository.findValidByTokenHash(tokenHash)).toMatchObject({ sensitive_access: 0 });
    await db.execute("UPDATE users SET sensitive_access = 1 WHERE id = ?", [id]);
    expect(await sessionRepository.findValidByTokenHash(tokenHash)).toMatchObject({ sensitive_access: 1 });
  });
});

describe("the sensitive permissions", () => {
  it("only the Super Administrator and Administrator roles hold them; the Viewer holds neither", async () => {
    for (const code of SENSITIVE_PERMISSIONS) expect(await holders(code), code).toEqual(["ADMIN", "SUPER_ADMIN"]);
  });
});

describe("findCampusWideRoleCodes (who may change the switch)", () => {
  it("lists roles held for the whole campus and ignores scoped assignments", async () => {
    const who = await createUserWithRole({ roleCode: "VIEWER" }); // whole campus
    const campus = await campusId();
    await userAdminRepository.insertAssignment({ userId: who, roleId: await roleId("ADMIN"), campusId: campus, scopeType: "ORGANIZATION", scopeId: 2, assignedBy: null });
    expect(await findCampusWideRoleCodes(who)).toEqual(["VIEWER"]);

    await userAdminRepository.insertAssignment({ userId: who, roleId: await roleId("ADMIN"), campusId: campus, assignedBy: null });
    expect((await findCampusWideRoleCodes(who)).sort()).toEqual(["ADMIN", "VIEWER"]);
  });

  it("does not count an inactive role", async () => {
    const code = unique("IT_OFF_ROLE");
    const [role] = await db.execute("INSERT INTO roles (code, name, is_active) VALUES (?, 'Off', 0)", [code]);
    const who = await createUserWithRole({ roleCode: "VIEWER" });
    try {
      await userAdminRepository.insertAssignment({ userId: who, roleId: role.insertId, campusId: await campusId(), assignedBy: null });
      expect(await findCampusWideRoleCodes(who)).toEqual(["VIEWER"]);
    } finally {
      // The test database is shared: another test expects every role to be active, so leave nothing behind.
      await db.execute("DELETE FROM user_role_assignments WHERE role_id = ?", [role.insertId]);
      await db.execute("DELETE FROM roles WHERE id = ?", [role.insertId]);
    }
  });
});

// 0019 on a database from before it: the two rights land on the Super Administrator and Administrator only, the new
// column starts off for everyone.
describe("0019 converts an existing database", () => {
  const SCRATCH = "chams_sensitive_test";

  afterAll(async () => {
    const conn = await connect();
    await conn.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``);
    await conn.end();
  });

  it("adds the switch (off), the two rights, and gives them to the administrator roles only", async () => {
    const conn = await connect();
    try {
      await conn.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``);
      await conn.query(`CREATE DATABASE \`${SCRATCH}\``);
      await conn.query(`USE \`${SCRATCH}\``);
      const files = (await fs.readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
      expect(files.filter((f) => f >= "0019")[0]).toBe("0019_add_sensitive_access.sql");
      for (const file of files.filter((f) => f < "0019")) await conn.query(await fs.readFile(path.join(MIGRATIONS_DIR, file), "utf8"));

      await conn.query(`
        INSERT INTO roles (code, name, is_system) VALUES ('SUPER_ADMIN', 'Super', 1), ('ADMIN', 'Admin', 1), ('VIEWER', 'Viewer', 1), ('HR_MANAGER', 'HR', 0);
        INSERT INTO users (username, display_name, password_hash) VALUES ('old_user', 'Old', 'x');
      `);
      await conn.query(await fs.readFile(path.join(MIGRATIONS_DIR, "0019_add_sensitive_access.sql"), "utf8"));

      const [[user]] = await conn.query("SELECT sensitive_access FROM users");
      expect(user.sensitive_access).toBe(0);
      const [rows] = await conn.query(
        `SELECT p.code AS permission, r.code AS role FROM role_permissions rp
           JOIN permissions p ON p.id = rp.permission_id JOIN roles r ON r.id = rp.role_id
          WHERE p.code IN ('HR.SENSITIVE.VIEW', 'PAYROLL.VIEW') ORDER BY p.code, r.code`,
      );
      expect(rows.map((r) => `${r.permission}:${r.role}`)).toEqual([
        "HR.SENSITIVE.VIEW:ADMIN",
        "HR.SENSITIVE.VIEW:SUPER_ADMIN",
        "PAYROLL.VIEW:ADMIN",
        "PAYROLL.VIEW:SUPER_ADMIN",
      ]);
    } finally {
      await conn.end();
    }
  });
});

describe("users.gender (migration 0028)", () => {
  it("is not set for a user created without one", async () => {
    const id = await userAdminRepository.insertUser({ username: unique("gen_none").toLowerCase(), displayName: "G", passwordHash: "x", createdBy: null });
    expect(await one("SELECT gender FROM users WHERE id = ?", [id])).toEqual({ gender: null });
    expect(await userAdminRepository.findGender(id)).toBeNull();
  });

  it("insertUser stores it and getUserDetail / findGender read it", async () => {
    const id = await userAdminRepository.insertUser({ username: unique("gen_ins").toLowerCase(), displayName: "G", passwordHash: "x", gender: "FEMALE", createdBy: null });
    expect(await userAdminRepository.getUserDetail(id)).toMatchObject({ gender: "FEMALE" });
    expect(await userAdminRepository.findGender(id)).toBe("FEMALE");
  });

  it("updateProfile changes it only when given, and null clears it", async () => {
    const id = await userAdminRepository.insertUser({ username: unique("gen_upd").toLowerCase(), displayName: "G", passwordHash: "x", gender: "MALE", createdBy: null });
    await userAdminRepository.updateProfile(id, { displayName: "Renamed", email: null }, null);
    expect(await userAdminRepository.findGender(id)).toBe("MALE");
    await userAdminRepository.updateProfile(id, { displayName: "Renamed", email: null, gender: "FEMALE" }, null);
    expect(await userAdminRepository.findGender(id)).toBe("FEMALE");
    await userAdminRepository.updateProfile(id, { displayName: "Renamed", email: null, gender: null }, null);
    expect(await userAdminRepository.findGender(id)).toBeNull();
  });

  it("the database refuses any value other than MALE or FEMALE", async () => {
    const id = await userAdminRepository.insertUser({ username: unique("gen_bad").toLowerCase(), displayName: "G", passwordHash: "x", createdBy: null });
    await expect(db.execute("UPDATE users SET gender = 'OTHER' WHERE id = ?", [id])).rejects.toBeTruthy();
  });
});
