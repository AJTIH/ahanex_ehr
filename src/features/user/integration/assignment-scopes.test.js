import fs from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { findUserPermissions } from "@/features/auth/repositories/permissionRepository";
import * as userAdminRepository from "@/features/user/repositories/userAdminRepository";
import { buildPermissionMaps } from "@/lib/auth/scope";
import { campusId, closePool, createUserWithRole, one, roleId, unique } from "../../../../test-support/integration-db.js";
import { connect } from "../../../../test-support/test-database.js";

afterAll(closePool);

const MIGRATIONS_DIR = path.resolve("database/migrations");

let campus;
let userId;
let viewerRole;

beforeAll(async () => {
  campus = await campusId();
  viewerRole = await roleId("VIEWER");
  userId = await createUserWithRole({ roleCode: "SUPER_ADMIN" }); // any user; its own CAMPUS row is created by the helper
});

const assign = (scopeType, scopeId = null, who = userId) =>
  userAdminRepository.insertAssignment({ userId: who, roleId: viewerRole, campusId: campus, scopeType, scopeId, assignedBy: null });

describe("user_role_assignments scopes (migration 0018)", () => {
  it("rows created the old way are whole-campus with no scope id", async () => {
    const row = await one("SELECT scope_type, scope_id FROM user_role_assignments WHERE user_id = ? LIMIT 1", [userId]);
    expect(row).toEqual({ scope_type: "CAMPUS", scope_id: null });
  });

  it("the same role can be held at several scopes", async () => {
    const who = await createUserWithRole({ roleCode: "VIEWER" }); // CAMPUS already
    await assign("ORGANIZATION", 2, who);
    await assign("ORGANIZATION", 3, who);
    await assign("DEPARTMENT", (await createDepartment(2)), who);
    await assign("SELF", null, who);
    const rows = await userAdminRepository.listAssignments(who);
    expect(rows.map((r) => r.scope_type)).toEqual(["CAMPUS", "ORGANIZATION", "ORGANIZATION", "DEPARTMENT", "SELF"]);
  });

  it("the same role at the same scope twice is refused - including whole-campus twice and own-records twice", async () => {
    const who = await createUserWithRole({ roleCode: "VIEWER" });
    await expect(assign("CAMPUS", null, who)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await assign("SELF", null, who);
    await expect(assign("SELF", null, who)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await assign("ORGANIZATION", 4, who);
    await expect(assign("ORGANIZATION", 4, who)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("the database itself refuses an organization / department without an id, and a campus / own-records row with one", async () => {
    const who = await createUserWithRole({ roleCode: "VIEWER" });
    for (const [type, id] of [["ORGANIZATION", null], ["DEPARTMENT", null], ["CAMPUS", 2], ["SELF", 2]]) {
      await expect(assign(type, id, who), `${type} / ${id}`).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    }
  });

  it("listAssignments names the organization or department a scope points at", async () => {
    const who = await createUserWithRole({ roleCode: "VIEWER" });
    await assign("ORGANIZATION", 2, who);
    const rows = await userAdminRepository.listAssignments(who);
    expect(rows.find((r) => r.scope_type === "ORGANIZATION")).toMatchObject({ scope_id: 2, scope_name: "Travancore Dental College" });
    expect(rows.find((r) => r.scope_type === "CAMPUS").scope_name).toBeNull();
  });

  it("getAssignment returns the scope (the audit row of a removal needs it)", async () => {
    const who = await createUserWithRole({ roleCode: "VIEWER" });
    const id = await assign("ORGANIZATION", 5, who);
    expect(await userAdminRepository.getAssignment(id)).toMatchObject({ scope_type: "ORGANIZATION", scope_id: 5 });
  });
});

describe("permissions from scoped assignments", () => {
  it("findUserPermissions carries the scope, and buildPermissionMaps keeps scoped rights out of the campus-wide map", async () => {
    const who = await createUserWithRole({ roleCode: "VIEWER" }); // whole campus: DASHBOARD.VIEW, USER.VIEW, ...
    const scopedRole = unique("IT_SCOPED_ROLE");
    const [role] = await db.execute("INSERT INTO roles (code, name) VALUES (?, 'Scoped only')", [scopedRole]);
    await db.execute("INSERT INTO role_permissions (role_id, permission_id) SELECT ?, id FROM permissions WHERE code = 'FILE.MANAGE'", [role.insertId]);
    await userAdminRepository.insertAssignment({ userId: who, roleId: role.insertId, campusId: campus, scopeType: "ORGANIZATION", scopeId: 3, assignedBy: null });

    try {
      const rows = await findUserPermissions(who);
      expect(rows.find((r) => r.code === "FILE.MANAGE")).toMatchObject({ scope_type: "ORGANIZATION", scope_id: 3 });
      expect(rows.find((r) => r.code === "USER.VIEW")).toMatchObject({ scope_type: "CAMPUS", scope_id: null });

      const { campusWide, scoped } = buildPermissionMaps(rows);
      expect(campusWide.get(campus).has("USER.VIEW")).toBe(true);
      expect(campusWide.get(campus).has("FILE.MANAGE")).toBe(false); // a scoped right never lands in the ordinary map
      expect([...scoped.get("FILE.MANAGE").organizationIds]).toEqual([3]);
    } finally {
      // The test database is shared: other tests count who holds FILE.MANAGE, so leave nothing behind.
      await db.execute("DELETE FROM user_role_assignments WHERE role_id = ?", [role.insertId]);
      await db.execute("DELETE FROM role_permissions WHERE role_id = ?", [role.insertId]);
      await db.execute("DELETE FROM roles WHERE id = ?", [role.insertId]);
    }
  });

  it("a Super Administrator held only for one organization is not counted by the last-admin guard", async () => {
    const before = await userAdminRepository.countActiveSuperAdminAssignments();
    const who = await createUserWithRole({ roleCode: "VIEWER" });
    await userAdminRepository.insertAssignment({ userId: who, roleId: await roleId("SUPER_ADMIN"), campusId: campus, scopeType: "ORGANIZATION", scopeId: 2, assignedBy: null });
    expect(await userAdminRepository.countActiveSuperAdminAssignments()).toBe(before);
  });

  it("listActiveOrganizations / listActiveDepartments give the options for the assignment form", async () => {
    const organizations = await userAdminRepository.listActiveOrganizations(campus);
    expect(organizations.slice(0, 2).map((o) => o.code)).toEqual(["TMH", "TDC"]);
    const departmentId = await createDepartment(2);
    const departments = await userAdminRepository.listActiveDepartments(campus);
    expect(departments.find((d) => Number(d.id) === departmentId)).toMatchObject({ organization_id: 2, organization_name: "Travancore Dental College" });
    await db.execute("UPDATE departments SET is_active = 0 WHERE id = ?", [departmentId]);
    expect((await userAdminRepository.listActiveDepartments(campus)).some((d) => Number(d.id) === departmentId)).toBe(false);
  });
});

async function createDepartment(organizationId) {
  const [result] = await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, 'Scope test')", [organizationId, unique("D")]);
  return Number(result.insertId);
}

// 0018 must carry an existing database across: every current assignment becomes whole-campus and keeps working.
// Proven on a scratch database stopped at 0017, the state of every database before this change.
describe("0018 converts an existing database", () => {
  const SCRATCH = "chams_scope_test";

  afterAll(async () => {
    const conn = await connect();
    await conn.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``);
    await conn.end();
  });

  it("makes every existing assignment whole-campus and swaps the unique key", async () => {
    const conn = await connect();
    try {
      await conn.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``);
      await conn.query(`CREATE DATABASE \`${SCRATCH}\``);
      await conn.query(`USE \`${SCRATCH}\``);
      const files = (await fs.readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
      expect(files.filter((f) => f >= "0018")[0]).toBe("0018_add_assignment_scopes.sql");
      for (const file of files.filter((f) => f < "0018")) await conn.query(await fs.readFile(path.join(MIGRATIONS_DIR, file), "utf8"));

      await conn.query(`
        INSERT INTO campuses (code, name) VALUES ('C1', 'Campus');
        INSERT INTO users (username, display_name, password_hash) VALUES ('old_user', 'Old', 'x');
        INSERT INTO roles (code, name) VALUES ('OLD_ROLE', 'Old role');
        INSERT INTO user_role_assignments (user_id, role_id, campus_id)
          SELECT u.id, r.id, c.id FROM users u, roles r, campuses c WHERE u.username = 'old_user' AND r.code = 'OLD_ROLE' AND c.code = 'C1';
      `);
      await conn.query(await fs.readFile(path.join(MIGRATIONS_DIR, "0018_add_assignment_scopes.sql"), "utf8"));

      const [[row]] = await conn.query("SELECT scope_type, scope_id, scope_key FROM user_role_assignments");
      expect(row).toEqual({ scope_type: "CAMPUS", scope_id: null, scope_key: 0 });

      const [keys] = await conn.query(
        "SELECT DISTINCT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'user_role_assignments' AND NON_UNIQUE = 0",
        [SCRATCH],
      );
      const names = keys.map((k) => k.INDEX_NAME);
      expect(names).toContain("uk_user_role_scope");
      expect(names).not.toContain("uk_user_role_campus");

      // the foreign key on user_id still has an index, so a user can still be looked up by its assignments
      await expect(conn.query("INSERT INTO user_role_assignments (user_id, role_id, campus_id) SELECT user_id, role_id, campus_id FROM user_role_assignments")).rejects.toMatchObject({
        code: "ER_DUP_ENTRY",
      });
    } finally {
      await conn.end();
    }
  });
});
