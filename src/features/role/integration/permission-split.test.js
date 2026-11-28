import fs from "node:fs/promises";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import * as roleRepository from "@/features/role/repositories/roleRepository";
import { closePool, one, unique } from "../../../../test-support/integration-db.js";

afterAll(closePool);

const MIGRATION = path.resolve("database/migrations/0014_split_user_role_manage_permissions.sql");
const codesOf = async (roleCode) => {
  const [rows] = await db.query(
    "SELECT p.code FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id WHERE r.code = ? ORDER BY p.code",
    [roleCode],
  );
  return rows.map((r) => r.code);
};

describe("USER/ROLE Add + Edit split (migration 0014 + seed)", () => {
  it("the catalogue has Add and Edit and no Manage for users and roles", async () => {
    const all = (await roleRepository.listPermissions()).map((p) => p.code);
    expect(all).toEqual(expect.arrayContaining(["USER.ADD", "USER.EDIT", "ROLE.ADD", "ROLE.EDIT"]));
    expect(all).not.toContain("USER.MANAGE");
    expect(all).not.toContain("ROLE.MANAGE");
  });

  it("SUPER_ADMIN holds all four new rights", async () => {
    expect(await codesOf("SUPER_ADMIN")).toEqual(expect.arrayContaining(["USER.ADD", "USER.EDIT", "ROLE.ADD", "ROLE.EDIT"]));
  });

  it("ADMIN can add and edit users but not roles (as it could not manage roles before)", async () => {
    const admin = await codesOf("ADMIN");
    expect(admin).toEqual(expect.arrayContaining(["USER.ADD", "USER.EDIT"]));
    expect(admin).not.toContain("ROLE.ADD");
    expect(admin).not.toContain("ROLE.EDIT");
  });

  it("VIEWER gets no Add or Edit", async () => {
    const viewer = await codesOf("VIEWER");
    expect(viewer.filter((c) => /\.(ADD|EDIT)$/.test(c))).toEqual([]);
  });

  it("re-running the migration over legacy MANAGE rows converts them and removes the old codes", async () => {
    // Recreate the pre-split state: a custom role holding both MANAGE rights plus a plain View right.
    await db.execute("INSERT IGNORE INTO permissions (code, module, description) VALUES ('USER.MANAGE','USER','legacy'), ('ROLE.MANAGE','ROLE','legacy')");
    const code = unique("IT_LEGACY");
    const [role] = await db.execute("INSERT INTO roles (code, name) VALUES (?, 'Legacy manager')", [code]);
    await db.execute(
      "INSERT INTO role_permissions (role_id, permission_id) SELECT ?, id FROM permissions WHERE code IN ('USER.MANAGE','ROLE.MANAGE','USER.VIEW')",
      [role.insertId],
    );
    const unrelated = unique("IT_VIEW_ONLY");
    const [viewOnly] = await db.execute("INSERT INTO roles (code, name) VALUES (?, 'View only')", [unrelated]);
    await db.execute("INSERT INTO role_permissions (role_id, permission_id) SELECT ?, id FROM permissions WHERE code = 'USER.VIEW'", [
      viewOnly.insertId,
    ]);

    const sql = await fs.readFile(MIGRATION, "utf8");
    const statements = sql
      .split("\n")
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n")
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const statement of statements) await db.query(statement);

    expect(await codesOf(code)).toEqual(["ROLE.ADD", "ROLE.EDIT", "USER.ADD", "USER.EDIT", "USER.VIEW"]);
    expect(await codesOf(unrelated)).toEqual(["USER.VIEW"]);
    expect(await one("SELECT COUNT(*) AS n FROM permissions WHERE code IN ('USER.MANAGE','ROLE.MANAGE')")).toMatchObject({ n: 0 });

    // A second run changes nothing (idempotent).
    for (const statement of statements) await db.query(statement);
    expect(await codesOf(code)).toEqual(["ROLE.ADD", "ROLE.EDIT", "USER.ADD", "USER.EDIT", "USER.VIEW"]);
  });
});
