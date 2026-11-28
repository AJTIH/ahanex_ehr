import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/role/repositories/roleRepository", () => ({
  listRoles: vi.fn(),
  getRole: vi.fn(),
  listPermissions: vi.fn(),
  findRolePermissions: vi.fn(),
  findPermissionsByIds: vi.fn(),
  insertRole: vi.fn(),
  updateRole: vi.fn(),
  replacePermissions: vi.fn(),
}));

const repo = await import("@/features/role/repositories/roleRepository");
const { auditService } = await import("@/services/auditService");
const { roleService } = await import("@/features/role/services/roleService");

const PERMS = [
  { id: 1, code: "USER.VIEW" },
  { id: 2, code: "ROLE.VIEW" },
  { id: 3, code: "AUDIT.VIEW" },
];
const manager = makeActor({ permissions: ["ROLE.VIEW", "ROLE.ADD", "ROLE.EDIT", "USER.VIEW", "ROLE.VIEW"] });
const viewer = makeActor({ permissions: ["ROLE.VIEW"] });
const adder = makeActor({ permissions: ["ROLE.VIEW", "ROLE.ADD", "USER.VIEW"] });
const editor = makeActor({ permissions: ["ROLE.VIEW", "ROLE.EDIT", "USER.VIEW"] });

const validCreate = { code: "ward_supervisor", name: "Ward Supervisor", description: "", permissionIds: [1] };
const role = (patch = {}) => ({ id: 4, code: "WARD_SUPERVISOR", name: "Ward Supervisor", is_system: 0, is_active: 1, ...patch });

beforeEach(() => {
  repo.findPermissionsByIds.mockImplementation(async (ids) => PERMS.filter((p) => ids.includes(p.id)));
  repo.insertRole.mockResolvedValue(4);
  repo.getRole.mockResolvedValue(role());
  repo.findRolePermissions.mockResolvedValue([PERMS[0]]);
});

describe("roleService.create", () => {
  it("creates the role, its permissions and an audit row in one transaction", async () => {
    await expect(roleService.create(manager, validCreate)).resolves.toEqual({ id: 4 });
    expect(repo.insertRole).toHaveBeenCalledWith(
      expect.objectContaining({ code: "WARD_SUPERVISOR", name: "Ward Supervisor", createdBy: manager.id }),
      TX,
    );
    expect(repo.replacePermissions).toHaveBeenCalledWith(4, [1], TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "CREATE", entityType: "roles", entityId: 4, actorUserId: manager.id }),
      TX,
    );
  });

  it("needs ROLE.ADD", async () => {
    await expect(roleService.create(viewer, validCreate)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.insertRole).not.toHaveBeenCalled();
  });

  it("refuses ROLE.ADD held only at another campus", async () => {
    const elsewhere = makeActor({ permissions: [], elsewhere: ["ROLE.ADD", "USER.VIEW"] });
    await expect(roleService.create(elsewhere, validCreate)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("validates the code format", async () => {
    await expect(roleService.create(manager, { ...validCreate, code: "1x" })).rejects.toMatchObject({ name: "ZodError" });
  });

  it("grant ceiling: cannot hand out a permission the actor does not hold", async () => {
    await expect(roleService.create(manager, { ...validCreate, permissionIds: [3] })).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: expect.stringMatching(/do not hold/),
    });
    expect(repo.insertRole).not.toHaveBeenCalled();
  });

  it("refuses unknown permission ids", async () => {
    await expect(roleService.create(manager, { ...validCreate, permissionIds: [1, 999] })).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });
  });

  it("turns a duplicate code into a 409", async () => {
    repo.insertRole.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(roleService.create(manager, validCreate)).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
  });
});

describe("roleService.update", () => {
  const update = (patch = {}) => ({ name: "Ward Supervisor", description: "", isActive: true, permissionIds: [1], ...patch });

  it("deactivates with isActive=false and audits the old and new flag", async () => {
    await roleService.update(manager, 4, update({ isActive: false }));
    expect(repo.updateRole).toHaveBeenCalledWith(4, expect.objectContaining({ isActive: false, updatedBy: manager.id }), TX);
    expect(repo.replacePermissions).not.toHaveBeenCalled();
    const [entry, conn] = auditService.record.mock.calls[0];
    expect(conn).toBe(TX);
    expect(entry).toMatchObject({ eventType: "UPDATE", oldValues: { isActive: true }, newValues: { isActive: false } });
  });

  it("records a PERMISSION_CHANGE with what was added and removed", async () => {
    await roleService.update(manager, 4, update({ permissionIds: [2] }));
    expect(repo.replacePermissions).toHaveBeenCalledWith(4, [2], TX);
    expect(auditService.record.mock.calls[0][0]).toMatchObject({
      eventType: "PERMISSION_CHANGE",
      oldValues: { removed: ["USER.VIEW"] },
      newValues: { added: ["ROLE.VIEW"] },
    });
  });

  it("requires isActive as a boolean (the old status enum is gone)", async () => {
    await expect(roleService.update(manager, 4, { ...update(), isActive: "ACTIVE" })).rejects.toMatchObject({
      name: "ZodError",
    });
  });

  it("throws ROLE_NOT_FOUND (404) for a missing role", async () => {
    repo.getRole.mockResolvedValue(null);
    await expect(roleService.update(manager, 404, update())).rejects.toMatchObject({ code: "ROLE_NOT_FOUND", status: 404 });
  });

  describe("SUPER_ADMIN is locked", () => {
    beforeEach(() => repo.getRole.mockResolvedValue(role({ code: "SUPER_ADMIN", is_system: 1 })));

    it("cannot be deactivated", async () => {
      await expect(roleService.update(manager, 1, update({ isActive: false }))).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(repo.updateRole).not.toHaveBeenCalled();
    });

    it("cannot have its permissions changed", async () => {
      await expect(roleService.update(manager, 1, update({ permissionIds: [2] }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    });

    it("can still have its description edited", async () => {
      await roleService.update(manager, 1, update({ description: "Break-glass role" }));
      expect(repo.updateRole).toHaveBeenCalled();
    });
  });

  it("an inactive role stays inactive when only the name changes", async () => {
    repo.getRole.mockResolvedValue(role({ is_active: 0 }));
    await roleService.update(manager, 4, update({ isActive: false, name: "Renamed" }));
    expect(auditService.record.mock.calls[0][0]).toMatchObject({ oldValues: { isActive: false }, newValues: { isActive: false } });
  });
});

describe("roleService.get / list", () => {
  it("needs ROLE.VIEW", async () => {
    await expect(roleService.list(makeActor())).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(roleService.get(makeActor(), 4)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("get returns the role with its permission ids and the catalogue", async () => {
    repo.listPermissions.mockResolvedValue(PERMS);
    await expect(roleService.get(viewer, 4)).resolves.toMatchObject({ id: 4, permissionIds: [1], allPermissions: PERMS });
  });
});

describe("Add and Edit are separate rights", () => {
  it("ROLE.ADD alone can create a role but not edit one", async () => {
    await expect(roleService.create(adder, validCreate)).resolves.toEqual({ id: 4 });
    await expect(roleService.update(adder, 4, { name: "Renamed", description: "", isActive: true, permissionIds: [1] })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(repo.updateRole).not.toHaveBeenCalled();
  });

  it("ROLE.EDIT alone can edit a role but not create one", async () => {
    await expect(roleService.create(editor, validCreate)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.insertRole).not.toHaveBeenCalled();
    await expect(
      roleService.update(editor, 4, { name: "Renamed", description: "", isActive: true, permissionIds: [1] }),
    ).resolves.not.toThrow();
  });

  it("the old ROLE.MANAGE code no longer grants anything", async () => {
    const legacy = makeActor({ permissions: ["ROLE.VIEW", "ROLE.MANAGE"] });
    await expect(roleService.create(legacy, validCreate)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
