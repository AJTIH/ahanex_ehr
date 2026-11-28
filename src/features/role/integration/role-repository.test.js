import { afterAll, describe, expect, it } from "vitest";
import * as roleRepository from "@/features/role/repositories/roleRepository";
import { closePool, unique } from "../../../../test-support/integration-db.js";

afterAll(closePool);

// The repository's SQL against the real schema: is_active round-trips as 1/0.
describe("roleRepository on MySQL", () => {
  it("a new role is active by default", async () => {
    const code = unique("RR_NEW");
    const id = await roleRepository.insertRole({ code, name: "New", description: null, createdBy: null });
    expect(await roleRepository.getRole(id)).toMatchObject({ code, is_active: 1, is_system: 0 });
  });

  it("updateRole writes isActive=false as 0 and back to 1", async () => {
    const id = await roleRepository.insertRole({ code: unique("RR_TOGGLE"), name: "Toggle", createdBy: null });
    await roleRepository.updateRole(id, { name: "Toggle", description: "off", isActive: false, updatedBy: null });
    expect(await roleRepository.getRole(id)).toMatchObject({ is_active: 0, description: "off" });
    await roleRepository.updateRole(id, { name: "Toggle", description: "on", isActive: true, updatedBy: null });
    expect((await roleRepository.getRole(id)).is_active).toBe(1);
  });

  it("listRoles returns is_active and the counts", async () => {
    const rows = await roleRepository.listRoles();
    const superAdmin = rows.find((r) => r.code === "SUPER_ADMIN");
    expect(superAdmin).toMatchObject({ is_active: 1, is_system: 1 });
    expect(Number(superAdmin.permission_count)).toBeGreaterThan(0);
  });

  it("replacePermissions swaps the set atomically within a call", async () => {
    const id = await roleRepository.insertRole({ code: unique("RR_PERMS"), name: "Perms", createdBy: null });
    const all = await roleRepository.listPermissions();
    const view = all.find((p) => p.code === "USER.VIEW");
    const manage = all.find((p) => p.code === "USER.EDIT");
    await roleRepository.replacePermissions(id, [view.id, manage.id]);
    await roleRepository.replacePermissions(id, [manage.id]);
    expect((await roleRepository.findRolePermissions(id)).map((p) => p.code)).toEqual(["USER.EDIT"]);
  });
});
