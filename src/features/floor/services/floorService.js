import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import * as floorRepository from "@/features/floor/repositories/floorRepository";
import { auditService } from "@/services/auditService";
import { sequenceService } from "@/services/sequenceService";
import { createFloorSchema, updateFloorSchema } from "@/features/floor/validations/floor-validation";

const notFound = () => new AppError("Floor not found.", { code: "FLOOR_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}

// A floor of another campus does not exist as far as this user is concerned.
const inCampus = (actor, floor) => Number(floor.campus_id) === Number(actor.activeCampusId);
const snapshot = (floor) => ({
  name: floor.name,
  levelNumber: Number(floor.level_number),
  isActive: Boolean(Number(floor.is_active)),
});

// Locations belong to the whole campus, so their rights are campus-wide only (a grant for one organization does not reach them).
async function requireCampusWide(actor, permission) {
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

async function assertNameFree(scopeId, name, exceptId = null) {
  const same = await floorRepository.findByName(scopeId, name);
  if (same && Number(same.id) !== Number(exceptId)) throw errors.conflict("A floor with this name already exists in this building.");
}

export const floorService = {
  async list(actor) {
    await requireCampusWide(actor, "FLOOR.VIEW");
    return floorRepository.listFloors(actor.activeCampusId);
  },

  async get(actor, id) {
    await requireCampusWide(actor, "FLOOR.VIEW");
    const floor = await floorRepository.getFloor(id);
    if (!floor || !inCampus(actor, floor)) throw notFound();
    return floor;
  },

  // The active buildings a new floor can go into.
  async formOptions(actor) {
    await requireCampusWide(actor, "FLOOR.VIEW");
    const buildings = await floorRepository.listBuildings(actor.activeCampusId);
    return { buildings: buildings.map((p) => ({ id: Number(p.id), name: p.name })) };
  },

  async create(actor, input) {
    const data = createFloorSchema.parse(input);
    await requireCampusWide(actor, "FLOOR.ADD");
    const parent = await floorRepository.getBuilding(data.buildingId);
    if (!parent || Number(parent.campus_id) !== Number(actor.activeCampusId) || !Number(parent.is_active)) {
      throw errors.validation("Choose an active building of this campus.");
    }
    await assertNameFree(data.buildingId, data.name);
    try {
      return await withTransaction(async (conn) => {
        // The code is issued by the server (FLR0001 ...) in this same transaction; the user never types it.
        const code = await sequenceService.nextCode(conn, { campusId: actor.activeCampusId, documentType: "FLOOR", prefix: "FLR" });
        const id = await floorRepository.insertFloor({ ...data, parentId: data.buildingId, code, createdBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "CREATE",
          entityType: "floors",
          entityId: id,
          summary: `Floor ${code} created`,
          newValues: { buildingId: data.buildingId, code, name: data.name, levelNumber: data.levelNumber },
        });
        return { id, code };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("A floor with this code or name already exists.");
      throw error;
    }
  },

  async update(actor, id, input) {
    const data = updateFloorSchema.parse(input);
    await requireCampusWide(actor, "FLOOR.EDIT");
    const floor = await floorRepository.getFloor(id);
    if (!floor || !inCampus(actor, floor)) throw notFound();
    const before = snapshot(floor);
    if (data.name !== before.name) await assertNameFree(floor.building_id, data.name, id);
    if (before.isActive && !data.isActive) {
      const used = await floorRepository.countActiveChildren(id);
      if (used > 0) throw errors.conflict(`Deactivate its ${used} active room(s) first.`);
    }

    await withTransaction(async (conn) => {
      await floorRepository.updateFloor(id, { ...data, updatedBy: actor.id }, conn);
      await audit(actor, conn, {
        eventType: "UPDATE",
        entityType: "floors",
        entityId: Number(id),
        summary: before.isActive && !data.isActive ? `Floor ${floor.code} deactivated` : `Floor ${floor.code} updated`,
        oldValues: before,
        newValues: { name: data.name, levelNumber: data.levelNumber, isActive: data.isActive },
      });
    });
  },
};
