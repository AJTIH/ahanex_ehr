import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import * as roleRepository from "@/features/role/repositories/roleRepository";
import { auditService } from "@/services/auditService";
import { createRoleSchema, updateRoleSchema } from "@/features/role/validations/role-validation";

const notFound = () => new AppError("Role not found.", { code: "ROLE_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record(
    { actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry },
    conn,
  );
}

// You can only grant (or take away) permissions you hold yourself.
function assertHoldsAll(actor, codes) {
  if (!codes.every((code) => hasPermission(actor, code))) {
    throw errors.forbidden("You cannot change permissions that you do not hold yourself.");
  }
}

async function resolvePermissions(ids) {
  const unique = [...new Set(ids)];
  const found = await roleRepository.findPermissionsByIds(unique);
  if (found.length !== unique.length) throw errors.validation("One or more permissions do not exist.");
  return found;
}

export const roleService = {
  async list(actor) {
    await requirePermission(actor, "ROLE.VIEW");
    return roleRepository.listRoles();
  },

  async get(actor, id) {
    await requirePermission(actor, "ROLE.VIEW");
    const role = await roleRepository.getRole(id);
    if (!role) throw notFound();
    const [permissions, allPermissions] = await Promise.all([
      roleRepository.findRolePermissions(id),
      roleRepository.listPermissions(),
    ]);
    return { ...role, permissionIds: permissions.map((p) => Number(p.id)), allPermissions };
  },

  async permissionCatalogue(actor) {
    await requirePermission(actor, "ROLE.VIEW");
    return roleRepository.listPermissions();
  },

  async create(actor, input) {
    const data = createRoleSchema.parse(input);
    await requirePermission(actor, "ROLE.ADD");
    const perms = await resolvePermissions(data.permissionIds);
    assertHoldsAll(actor, perms.map((p) => p.code));
    try {
      return await withTransaction(async (conn) => {
        const id = await roleRepository.insertRole({ ...data, createdBy: actor.id }, conn);
        await roleRepository.replacePermissions(id, perms.map((p) => p.id), conn);
        await audit(actor, conn, {
          eventType: "CREATE",
          entityType: "roles",
          entityId: id,
          summary: `Role ${data.code} created with ${perms.length} permission(s)`,
          newValues: { code: data.code, name: data.name, permissions: perms.map((p) => p.code) },
        });
        return { id };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("A role with this code already exists.");
      throw error;
    }
  },

  async update(actor, id, input) {
    const data = updateRoleSchema.parse(input);
    await requirePermission(actor, "ROLE.EDIT");
    const role = await roleRepository.getRole(id);
    if (!role) throw notFound();

    const before = await roleRepository.findRolePermissions(id);
    const beforeCodes = before.map((p) => p.code);
    const after = await resolvePermissions(data.permissionIds);
    const afterCodes = after.map((p) => p.code);

    const added = afterCodes.filter((c) => !beforeCodes.includes(c));
    const removed = beforeCodes.filter((c) => !afterCodes.includes(c));
    const permsChanged = added.length > 0 || removed.length > 0;

    const wasActive = Boolean(Number(role.is_active));

    // SUPER_ADMIN is the break-glass role: its permissions and active flag are locked.
    if (role.code === "SUPER_ADMIN" && (permsChanged || data.isActive !== wasActive)) {
      throw errors.forbidden("The Super Administrator role's permissions and active state are locked.");
    }
    assertHoldsAll(actor, [...added, ...removed]);

    await withTransaction(async (conn) => {
      await roleRepository.updateRole(id, { ...data, updatedBy: actor.id }, conn);
      if (permsChanged) {
        await roleRepository.replacePermissions(id, after.map((p) => p.id), conn);
      }
      await audit(actor, conn, {
        eventType: permsChanged ? "PERMISSION_CHANGE" : "UPDATE",
        entityType: "roles",
        entityId: Number(id),
        summary: permsChanged
          ? `Role ${role.code} permissions changed (+${added.length} / -${removed.length})`
          : `Role ${role.code} updated`,
        oldValues: { name: role.name, isActive: wasActive, ...(permsChanged ? { removed } : {}) },
        newValues: { name: data.name, isActive: data.isActive, ...(permsChanged ? { added } : {}) },
      });
    });
  },
};
