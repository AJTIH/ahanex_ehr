import "server-only";
import { hasPermission, requireScope } from "@/lib/auth/authorization";
import { resolveScope, scopeAllows, scopeSql } from "@/lib/auth/scope";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import * as departmentRepository from "@/features/department/repositories/departmentRepository";
import { auditService } from "@/services/auditService";
import { stockService } from "@/features/inventory/services/stockService";
import { sequenceService } from "@/services/sequenceService";
import { createDepartmentSchema, updateDepartmentSchema } from "@/features/department/validations/department-validation";

const notFound = () => new AppError("Department not found.", { code: "DEPARTMENT_NOT_FOUND", status: 404 });
const MAX_DEPTH = 50; // a guard for the loop check; real hierarchies are a handful of levels

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}

// A department of another campus does not exist as far as this user is concerned.
const inCampus = (actor, department) => Number(department.campus_id) === Number(actor.activeCampusId);
const recordOf = (department) => ({ organizationId: department.organization_id, departmentId: department.id });

function snapshot(department) {
  return {
    name: department.name,
    description: department.description ?? null,
    costCentre: department.cost_centre ?? null,
    isStore: Boolean(Number(department.is_store)),
    isPharmacy: Boolean(Number(department.is_pharmacy)),
    parentDepartmentId: department.parent_department_id == null ? null : Number(department.parent_department_id),
    headUserId: department.head_user_id == null ? null : Number(department.head_user_id),
    isActive: Boolean(Number(department.is_active)),
  };
}

// The organization must be one of this campus's, and active.
async function loadOrganization(actor, organizationId) {
  const organization = await departmentRepository.getOrganization(organizationId);
  if (!organization || Number(organization.campus_id) !== Number(actor.activeCampusId) || !Number(organization.is_active)) {
    throw errors.validation("Choose an active organization of this campus.");
  }
  return organization;
}

// A parent must exist, belong to the same organization and be active; it can never be the department itself or one of
// its own descendants (that would be a loop).
async function assertParent(parentId, { organizationId, selfId = null, actor, scope }) {
  if (parentId == null) return;
  const parent = await departmentRepository.getDepartment(parentId);
  if (!parent || Number(parent.organization_id) !== Number(organizationId)) {
    throw errors.validation("The parent department must be in the same organization.");
  }
  // Nobody can attach a department under one they cannot see.
  if (!scopeAllows(scope, recordOf(parent), actor)) throw errors.forbidden("You cannot use that parent department.");
  if (!Number(parent.is_active)) throw errors.validation("The parent department is inactive.");
  if (selfId == null) return;
  let cursor = Number(parentId);
  for (let depth = 0; cursor != null && depth < MAX_DEPTH; depth += 1) {
    if (cursor === Number(selfId)) throw errors.validation("A department cannot sit under itself or one of its own sub-departments.");
    cursor = await departmentRepository.getParentId(cursor);
  }
}

async function assertHead(headUserId) {
  if (headUserId == null) return;
  const user = await departmentRepository.getUser(headUserId);
  if (!user || user.status !== "ACTIVE") throw errors.validation("The department head must be an active user.");
}

export const departmentService = {
  // The departments the user's scope covers. A scoped manager sees only their organization / department.
  async list(actor) {
    const scope = await requireScope(actor, "DEPARTMENT.VIEW");
    const where = scopeSql(scope, { organization: "d.organization_id", department: "d.id" }, actor);
    return departmentRepository.listDepartments(where, actor.activeCampusId);
  },

  async get(actor, id) {
    const scope = await requireScope(actor, "DEPARTMENT.VIEW");
    const department = await departmentRepository.getDepartment(id);
    if (!department || !inCampus(actor, department)) throw notFound();
    if (!scopeAllows(scope, recordOf(department), actor)) throw errors.forbidden();
    return department;
  },

  // What the form needs: organizations the user may add to, the departments they can see (for the parent list), and the
  // people who can be named head (only for someone who may see the user list, so no user directory leaks).
  async formOptions(actor) {
    const viewScope = await requireScope(actor, "DEPARTMENT.VIEW");
    const addScope = resolveScope(actor, "DEPARTMENT.ADD");
    const [organizations, departments, candidates] = await Promise.all([
      departmentRepository.listOrganizations(actor.activeCampusId),
      departmentRepository.listDepartments(scopeSql(viewScope, { organization: "d.organization_id", department: "d.id" }, actor), actor.activeCampusId),
      hasPermission(actor, "USER.VIEW") ? departmentRepository.listHeadCandidates() : [],
    ]);
    return {
      organizations: organizations
        .filter((o) => scopeAllows(addScope, { organizationId: o.id }, actor))
        .map((o) => ({ id: Number(o.id), name: o.name })),
      departments: departments
        .filter((d) => Number(d.is_active))
        .map((d) => ({ id: Number(d.id), name: d.name, code: d.code, organizationId: Number(d.organization_id), parentId: d.parent_department_id == null ? null : Number(d.parent_department_id) })),
      headCandidates: candidates.map((u) => ({ id: Number(u.id), name: u.display_name, username: u.username })),
    };
  },

  async create(actor, input) {
    const data = createDepartmentSchema.parse(input);
    const scope = await requireScope(actor, "DEPARTMENT.ADD");
    if (!scopeAllows(scope, { organizationId: data.organizationId }, actor)) throw errors.forbidden();
    await loadOrganization(actor, data.organizationId);
    await assertParent(data.parentDepartmentId, { organizationId: data.organizationId, actor, scope: resolveScope(actor, "DEPARTMENT.VIEW") });
    if (data.headUserId != null) {
      if (!hasPermission(actor, "USER.VIEW")) throw errors.forbidden("You cannot choose a department head without the right to view users.");
      await assertHead(data.headUserId);
    }
    try {
      return await withTransaction(async (conn) => {
        // The code is issued by the server (DEP0001, DEP0002 ...) in this same transaction; the user never types it.
        const code = await sequenceService.nextCode(conn, { campusId: actor.activeCampusId, documentType: "DEPARTMENT", prefix: "DEP" });
        const id = await departmentRepository.insertDepartment({ ...data, code, createdBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "CREATE",
          entityType: "departments",
          entityId: id,
          summary: `Department ${code} created`,
          newValues: { organizationId: data.organizationId, code, name: data.name, isStore: Boolean(data.isStore), isPharmacy: Boolean(data.isPharmacy), parentDepartmentId: data.parentDepartmentId ?? null, headUserId: data.headUserId ?? null },
        });
        return { id, code };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("A department with this code already exists in this organization.");
      throw error;
    }
  },

  async update(actor, id, input) {
    const data = updateDepartmentSchema.parse(input);
    const scope = await requireScope(actor, "DEPARTMENT.EDIT");
    const department = await departmentRepository.getDepartment(id);
    if (!department || !inCampus(actor, department)) throw notFound();
    if (!scopeAllows(scope, recordOf(department), actor)) throw errors.forbidden();
    const before = snapshot(department);

    if ((data.parentDepartmentId ?? null) !== before.parentDepartmentId) {
      await assertParent(data.parentDepartmentId ?? null, { organizationId: department.organization_id, selfId: id, actor, scope: resolveScope(actor, "DEPARTMENT.VIEW") });
    }
    if ((data.headUserId ?? null) !== before.headUserId) {
      if (!hasPermission(actor, "USER.VIEW")) throw errors.forbidden("You cannot change the department head without the right to view users.");
      await assertHead(data.headUserId);
    }
    // A department that holds stock cannot stop being a store or be deactivated: move or write the stock off first.
    if (before.isStore && (!data.isStore || (before.isActive && !data.isActive)) && (await stockService.departmentHoldsStock(id))) {
      throw errors.conflict("This department still holds stock. Move or write it off before switching off Store or deactivating it.");
    }
    // A department named in the store map keeps its Store / Pharmacy switches until it is taken out of the map.
    if (((before.isStore && !data.isStore) || (before.isPharmacy && !data.isPharmacy)) && (await departmentRepository.isInStoreMap(id))) {
      throw errors.conflict("This department is in the store map. Remove it from the store map before switching off Store or Pharmacy.");
    }
    // ... and stays active while it is in the map: an inactive mapped store would still receive stock that Move cannot take out again.
    if (before.isActive && !data.isActive && (await departmentRepository.isInStoreMap(id))) {
      throw errors.conflict("This department is in the store map. Remove it from the store map before deactivating it.");
    }
    if (before.isActive && !data.isActive) {
      const children = await departmentRepository.countActiveChildren(id);
      if (children > 0) {
        throw errors.conflict(`Move or deactivate its ${children} active sub-department${children === 1 ? "" : "s"} first.`);
      }
    }
    if (!before.isActive && data.isActive && data.parentDepartmentId != null) {
      const parent = await departmentRepository.getDepartment(data.parentDepartmentId);
      if (!parent || !Number(parent.is_active)) throw errors.conflict("Activate the parent department first.");
    }

    await withTransaction(async (conn) => {
      await departmentRepository.updateDepartment(id, { ...data, updatedBy: actor.id }, conn);
      const after = { ...snapshot(department), ...data, isStore: Boolean(data.isStore), isPharmacy: Boolean(data.isPharmacy), description: data.description ?? null, costCentre: data.costCentre ?? null, parentDepartmentId: data.parentDepartmentId ?? null, headUserId: data.headUserId ?? null };
      await audit(actor, conn, {
        eventType: "UPDATE",
        entityType: "departments",
        entityId: Number(id),
        summary: before.isActive && !after.isActive ? `Department ${department.code} deactivated` : `Department ${department.code} updated`,
        oldValues: before,
        newValues: after,
      });
    });
  },
};
