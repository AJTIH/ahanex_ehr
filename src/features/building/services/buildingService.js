import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import * as buildingRepository from "@/features/building/repositories/buildingRepository";
import { auditService } from "@/services/auditService";
import { sequenceService } from "@/services/sequenceService";
import { createBuildingSchema, updateBuildingSchema } from "@/features/building/validations/building-validation";

const notFound = () => new AppError("Building not found.", { code: "BUILDING_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}

// A building of another campus does not exist as far as this user is concerned.
const inCampus = (actor, building) => Number(building.campus_id) === Number(actor.activeCampusId);
const snapshot = (building) => ({
  name: building.name,
  organizationId: building.organization_id == null ? null : Number(building.organization_id),
  isActive: Boolean(Number(building.is_active)),
});

// Locations belong to the whole campus, so their rights are campus-wide only (a grant for one organization does not reach them).
async function requireCampusWide(actor, permission) {
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

async function assertNameFree(scopeId, name, exceptId = null) {
  const same = await buildingRepository.findByName(scopeId, name);
  if (same && Number(same.id) !== Number(exceptId)) throw errors.conflict("A building with this name already exists in this campus.");
}

// The owning organization (optional) must be an active one of this campus.
async function assertOrganization(actor, organizationId) {
  if (organizationId == null) return;
  const organization = await buildingRepository.getOrganization(organizationId);
  if (!organization || Number(organization.campus_id) !== Number(actor.activeCampusId) || !Number(organization.is_active)) {
    throw errors.validation("Choose an active organization of this campus.");
  }
}

export const buildingService = {
  async list(actor) {
    await requireCampusWide(actor, "BUILDING.VIEW");
    return buildingRepository.listBuildings(actor.activeCampusId);
  },

  async get(actor, id) {
    await requireCampusWide(actor, "BUILDING.VIEW");
    const building = await buildingRepository.getBuilding(id);
    if (!building || !inCampus(actor, building)) throw notFound();
    return building;
  },

  // The active organizations a building can be given to.
  async formOptions(actor) {
    await requireCampusWide(actor, "BUILDING.VIEW");
    const organizations = await buildingRepository.listOrganizations(actor.activeCampusId);
    return { organizations: organizations.map((o) => ({ id: Number(o.id), name: o.name })) };
  },

  async create(actor, input) {
    const data = createBuildingSchema.parse(input);
    await requireCampusWide(actor, "BUILDING.ADD");
    await assertOrganization(actor, data.organizationId);
    await assertNameFree(actor.activeCampusId, data.name);
    try {
      return await withTransaction(async (conn) => {
        // The code is issued by the server (BLD0001 ...) in this same transaction; the user never types it.
        const code = await sequenceService.nextCode(conn, { campusId: actor.activeCampusId, documentType: "BUILDING", prefix: "BLD" });
        const id = await buildingRepository.insertBuilding({ ...data, campusId: actor.activeCampusId, code, createdBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "CREATE",
          entityType: "buildings",
          entityId: id,
          summary: `Building ${code} created`,
          newValues: { code, name: data.name, organizationId: data.organizationId },
        });
        return { id, code };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("A building with this code or name already exists.");
      throw error;
    }
  },

  async update(actor, id, input) {
    const data = updateBuildingSchema.parse(input);
    await requireCampusWide(actor, "BUILDING.EDIT");
    const building = await buildingRepository.getBuilding(id);
    if (!building || !inCampus(actor, building)) throw notFound();
    const before = snapshot(building);
    if (data.organizationId !== before.organizationId) await assertOrganization(actor, data.organizationId);
    if (data.name !== before.name) await assertNameFree(actor.activeCampusId, data.name, id);
    if (before.isActive && !data.isActive) {
      const used = await buildingRepository.countActiveChildren(id);
      if (used > 0) throw errors.conflict(`Deactivate its ${used} active floor(s) first.`);
    }

    await withTransaction(async (conn) => {
      await buildingRepository.updateBuilding(id, { ...data, updatedBy: actor.id }, conn);
      await audit(actor, conn, {
        eventType: "UPDATE",
        entityType: "buildings",
        entityId: Number(id),
        summary: before.isActive && !data.isActive ? `Building ${building.code} deactivated` : `Building ${building.code} updated`,
        oldValues: before,
        newValues: { name: data.name, organizationId: data.organizationId, isActive: data.isActive },
      });
    });
  },
};
