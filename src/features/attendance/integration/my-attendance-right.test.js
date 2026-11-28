import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { closePool } from "../../../../test-support/integration-db.js";

afterAll(closePool);

// Migration 0077 against a real MySQL.
describe("migration 0077 - the My attendance right", () => {
  it("creates the right once, in the HR module", async () => {
    const [rows] = await db.execute("SELECT module, description FROM permissions WHERE code = 'HR.MYATTEND.ACCESS'");
    expect(rows).toHaveLength(1);
    expect(rows[0].module).toBe("HR");
  });

  it("gives it to the administrators and the HR roles, and to no other seeded role", async () => {
    const [rows] = await db.execute(
      "SELECT r.code FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id WHERE p.code = 'HR.MYATTEND.ACCESS' ORDER BY r.code",
    );
    const roles = rows.map((r) => r.code);
    for (const role of ["ADMIN", "HR_MANAGER", "HR_STAFF", "SUPER_ADMIN"]) expect(roles, role).toContain(role);
    expect(roles).not.toContain("ROSTER_HEAD");
    expect(roles).not.toContain("ROSTER_INCHARGE");
  });
});
