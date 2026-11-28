import fs from "node:fs/promises";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import * as roleRepository from "@/features/role/repositories/roleRepository";
import { PERMISSIONS } from "@/constants/permission-catalogue";
import { closePool, unique } from "../../../../test-support/integration-db.js";

afterAll(closePool);

const MIGRATION = path.resolve("database/migrations/0017_add_menu_access_permissions.sql");
const ACCESS_MENUS = ["USER.ACCESS", "ROLE.ACCESS", "FILE.ACCESS", "BIS.FETCH.ACCESS"];

const codesOf = async (roleCode) => {
  const [rows] = await db.query(
    "SELECT p.code FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id WHERE r.code = ? ORDER BY p.code",
    [roleCode],
  );
  return rows.map((r) => r.code);
};

describe("permission catalogue in the database (seeded from src/constants/permission-catalogue.js)", () => {
  it("holds exactly the permissions the catalogue lists", async () => {
    const stored = (await roleRepository.listPermissions()).map((p) => p.code).sort();
    expect(stored).toEqual(PERMISSIONS.map((p) => p.code).sort());
  });

  it("SUPER_ADMIN holds every permission", async () => {
    // Compared as sorted sets: MySQL's collation and JavaScript order "." and "_" differently (CAMPUS.ACCESS vs CAMPUS_PROFILE.*).
    expect([...(await codesOf("SUPER_ADMIN"))].sort()).toEqual(PERMISSIONS.map((p) => p.code).sort());
  });

  it("ADMIN opens every menu but cannot add or edit roles", async () => {
    const admin = await codesOf("ADMIN");
    expect(admin).toEqual(expect.arrayContaining(ACCESS_MENUS));
    expect(admin).not.toContain("ROLE.ADD");
    expect(admin).not.toContain("ROLE.EDIT");
  });

  it("VIEWER opens Users and Roles (it can read them) but not File storage or BIS data fetch", async () => {
    const viewer = await codesOf("VIEWER");
    expect(viewer).toEqual(expect.arrayContaining(["USER.ACCESS", "ROLE.ACCESS", "USER.VIEW", "ROLE.VIEW"]));
    expect(viewer).not.toContain("FILE.ACCESS");
    expect(viewer).not.toContain("BIS.FETCH.ACCESS");
    expect(viewer).not.toContain("SETTINGS.ACCESS");
  });
});

describe("migration 0017 over a role that predates the Access rights", () => {
  it("gives Access to the menus the role already uses, and only those, and is safe to repeat", async () => {
    const code = unique("IT_NOACCESS");
    const [role] = await db.execute("INSERT INTO roles (code, name) VALUES (?, 'Pre-access role')", [code]);
    await db.execute(
      "INSERT INTO role_permissions (role_id, permission_id) SELECT ?, id FROM permissions WHERE code IN ('USER.VIEW', 'FILE.MANAGE')",
      [role.insertId],
    );

    const sql = await fs.readFile(MIGRATION, "utf8");
    const statements = sql
      .split("\n")
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n")
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);
    const expected = ["FILE.ACCESS", "FILE.MANAGE", "USER.ACCESS", "USER.VIEW"];

    for (const statement of statements) await db.query(statement);
    expect(await codesOf(code)).toEqual(expected);

    for (const statement of statements) await db.query(statement);
    expect(await codesOf(code)).toEqual(expected);
  });
});
