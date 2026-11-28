import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { resolveScope, scopeAllows, scopeSql } from "@/lib/auth/scope";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import * as designationRepository from "@/features/designation/repositories/designationRepository";
import { auditService } from "@/services/auditService";
import { sequenceService } from "@/services/sequenceService";
import { seniorityLevelService } from "@/features/seniority-level/services/seniorityLevelService";
import { createDesignationSchema, updateDesignationSchema } from "@/features/designation/validations/designation-validation";

const notFound = () => new AppError("Designation not found.", { code: "DESIGNATION_NOT_FOUND", status: 404 });
const COLUMNS = { organization: "g.organization_id" };

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}

// A designation of another campus does not exist as far as this user is concerned.
const inCampus = (actor, designation) => Number(designation.campus_id) === Number(actor.activeCampusId);
const recordOf = (designation) => ({ organizationId: designation.organization_id });
const snapshot = (designation) => ({
  name: designation.name,
  isActive: Boolean(Number(designation.is_active)),
  seniorityLevelId: designation.seniority_level_id == null ? null : Number(designation.seniority_level_id),
});

async function assertNameFree(organizationId, name, exceptId = null) {
  const same = await designationRepository.findByName(organizationId, name);
  if (same && Number(same.id) !== Number(exceptId)) throw errors.conflict("A designation with this name already exists in this organization.");
}

export const designationService = {
  async list(actor) {
    const scope = await requireScope(actor, "DESIGNATION.VIEW");
    return designationRepository.listDesignations(scopeSql(scope, COLUMNS, actor), actor.activeCampusId);
  },

  async get(actor, id) {
    const scope = await requireScope(actor, "DESIGNATION.VIEW");
    const designation = await designationRepository.getDesignation(id);
    if (!designation || !inCampus(actor, designation)) throw notFound();
    if (!scopeAllows(scope, recordOf(designation), actor)) throw errors.forbidden();
    return designation;
  },

  // The organizations this user may add a designation to.
  async formOptions(actor) {
    await requireScope(actor, "DESIGNATION.VIEW");
    const addScope = resolveScope(actor, "DESIGNATION.ADD");
    const organizations = await designationRepository.listOrganizations(actor.activeCampusId);
    return {
      organizations: organizations
        .filter((o) => scopeAllows(addScope, { organizationId: o.id }, actor))
        .map((o) => ({ id: Number(o.id), name: o.name })),
      seniorityLevels: await seniorityLevelService.listActive(actor),
    };
  },

  async create(actor, input) {
    const data = createDesignationSchema.parse(input);
    const scope = await requireScope(actor, "DESIGNATION.ADD");
    if (!scopeAllows(scope, { organizationId: data.organizationId }, actor)) throw errors.forbidden();
    const organization = await designationRepository.getOrganization(data.organizationId);
    if (!organization || Number(organization.campus_id) !== Number(actor.activeCampusId) || !Number(organization.is_active)) {
      throw errors.validation("Choose an active organization of this campus.");
    }
    await assertNameFree(data.organizationId, data.name);
    try {
      return await withTransaction(async (conn) => {
        // An ACTIVE level of this campus, read with a shared lock so it cannot be deactivated before this transaction commits.
        if (data.seniorityLevelId !== null) await seniorityLevelService.assertActiveForUse(actor, data.seniorityLevelId, conn);
        // The code is issued by the server (DSG0001 ...) in this same transaction; the user never types it.
        const code = await sequenceService.nextCode(conn, { campusId: actor.activeCampusId, documentType: "DESIGNATION", prefix: "DSG" });
        const id = await designationRepository.insertDesignation({ ...data, code, createdBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "CREATE",
          entityType: "designations",
          entityId: id,
          summary: `Designation ${code} created`,
          newValues: { organizationId: data.organizationId, code, name: data.name, seniorityLevelId: data.seniorityLevelId },
        });
        return { id, code };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("A designation with this code already exists.");
      throw error;
    }
  },

  async update(actor, id, input) {
    const data = updateDesignationSchema.parse(input);
    const scope = await requireScope(actor, "DESIGNATION.EDIT");
    const designation = await designationRepository.getDesignation(id);
    if (!designation || !inCampus(actor, designation)) throw notFound();
    if (!scopeAllows(scope, recordOf(designation), actor)) throw errors.forbidden();
    const before = snapshot(designation);
    if (data.name !== before.name) await assertNameFree(designation.organization_id, data.name, id);

    await withTransaction(async (conn) => {
      // An active designation, or a newly chosen level, needs an ACTIVE level (shared lock, checked here so it cannot go stale).
      // An inactive designation may keep a level that was deactivated since; it cannot be reactivated with it.
      if (data.seniorityLevelId !== null && (data.isActive || data.seniorityLevelId !== before.seniorityLevelId)) {
        await seniorityLevelService.assertActiveForUse(actor, data.seniorityLevelId, conn);
      }
      await designationRepository.updateDesignation(id, { ...data, updatedBy: actor.id }, conn);
      await audit(actor, conn, {
        eventType: "UPDATE",
        entityType: "designations",
        entityId: Number(id),
        summary: before.isActive && !data.isActive ? `Designation ${designation.code} deactivated` : `Designation ${designation.code} updated`,
        oldValues: before,
        newValues: { name: data.name, isActive: data.isActive, seniorityLevelId: data.seniorityLevelId },
      });
    });
  },
};
