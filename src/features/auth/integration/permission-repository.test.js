import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { findUserCampuses, findUserPermissions } from "@/features/auth/repositories/permissionRepository";
import { countActiveSuperAdminAssignments } from "@/features/user/repositories/userAdminRepository";
import { campusId, closePool, createUserWithRole, unique } from "../../../../test-support/integration-db.js";

afterAll(closePool);

const codes = async (userId) => (await findUserPermissions(userId)).map((r) => r.code).sort();

// Permissions come only through ACTIVE roles at ACTIVE campuses (is_active = 1). These are the
// queries getCurrentUser() relies on, so a deactivated role must take effect immediately.
describe("permission resolution with is_active", () => {
  it("a VIEWER gets the seeded VIEWER permissions at the campus", async () => {
    const userId = await createUserWithRole({ roleCode: "VIEWER" });
    expect(await codes(userId)).toContain("ROLE.VIEW");
    expect(await codes(userId)).not.toContain("ROLE.EDIT");
    expect((await findUserCampuses(userId)).map((c) => c.code)).toEqual(["TMC"]);
  });

  it("deactivating the role removes its permissions and the campus", async () => {
    const roleCode = unique("IT_ROLE");
    const [role] = await db.execute("INSERT INTO roles (code, name) VALUES (?, 'temp')", [roleCode]);
    await db.execute(
      "INSERT INTO role_permissions (role_id, permission_id) SELECT ?, id FROM permissions WHERE code = 'USER.VIEW'",
      [role.insertId],
    );
    const userId = await createUserWithRole({ roleCode });
    expect(await codes(userId)).toEqual(["USER.VIEW"]);

    await db.execute("UPDATE roles SET is_active = 0 WHERE id = ?", [role.insertId]);
    expect(await codes(userId)).toEqual([]);
    expect(await findUserCampuses(userId)).toEqual([]);
  });

  it("an inactive campus is not offered as the user's campus", async () => {
    const code = unique("CAMP");
    const [campus] = await db.execute("INSERT INTO campuses (code, name, is_active) VALUES (?, 'Closed campus', 0)", [code]);
    const userId = await createUserWithRole({ roleCode: "VIEWER", campus: campus.insertId });
    expect(await findUserCampuses(userId)).toEqual([]);
    expect(Number(await campusId())).toBeGreaterThan(0);
  });

  it("the last-Super-Administrator guard counts only active roles and active users", async () => {
    const before = await countActiveSuperAdminAssignments();
    const userId = await createUserWithRole({ roleCode: "SUPER_ADMIN" });
    expect(await countActiveSuperAdminAssignments()).toBe(before + 1);
    await db.execute("UPDATE users SET status = 'DISABLED' WHERE id = ?", [userId]);
    expect(await countActiveSuperAdminAssignments()).toBe(before);
  });
});
