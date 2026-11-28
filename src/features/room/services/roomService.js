import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import * as roomRepository from "@/features/room/repositories/roomRepository";
import { auditService } from "@/services/auditService";
import { sequenceService } from "@/services/sequenceService";
import { createRoomSchema, updateRoomSchema } from "@/features/room/validations/room-validation";

const notFound = () => new AppError("Room not found.", { code: "ROOM_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}

// A room of another campus does not exist as far as this user is concerned.
const inCampus = (actor, room) => Number(room.campus_id) === Number(actor.activeCampusId);
const snapshot = (room) => ({
  name: room.name,
  isActive: Boolean(Number(room.is_active)),
});

// Locations belong to the whole campus, so their rights are campus-wide only (a grant for one organization does not reach them).
async function requireCampusWide(actor, permission) {
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

async function assertNameFree(scopeId, name, exceptId = null) {
  const same = await roomRepository.findByName(scopeId, name);
  if (same && Number(same.id) !== Number(exceptId)) throw errors.conflict("A room with this name already exists on this floor.");
}

export const roomService = {
  async list(actor) {
    await requireCampusWide(actor, "ROOM.VIEW");
    return roomRepository.listRooms(actor.activeCampusId);
  },

  async get(actor, id) {
    await requireCampusWide(actor, "ROOM.VIEW");
    const room = await roomRepository.getRoom(id);
    if (!room || !inCampus(actor, room)) throw notFound();
    return room;
  },

  // The active floors a new room can go into.
  async formOptions(actor) {
    await requireCampusWide(actor, "ROOM.VIEW");
    const floors = await roomRepository.listFloors(actor.activeCampusId);
    return { floors: floors.map((p) => ({ id: Number(p.id), name: p.name })) };
  },

  async create(actor, input) {
    const data = createRoomSchema.parse(input);
    await requireCampusWide(actor, "ROOM.ADD");
    const parent = await roomRepository.getFloor(data.floorId);
    if (!parent || Number(parent.campus_id) !== Number(actor.activeCampusId) || !Number(parent.is_active)) {
      throw errors.validation("Choose an active floor of this campus.");
    }
    await assertNameFree(data.floorId, data.name);
    try {
      return await withTransaction(async (conn) => {
        // The code is issued by the server (RM0001 ...) in this same transaction; the user never types it.
        const code = await sequenceService.nextCode(conn, { campusId: actor.activeCampusId, documentType: "ROOM", prefix: "RM" });
        const id = await roomRepository.insertRoom({ ...data, parentId: data.floorId, code, createdBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "CREATE",
          entityType: "rooms",
          entityId: id,
          summary: `Room ${code} created`,
          newValues: { floorId: data.floorId, code, name: data.name },
        });
        return { id, code };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("A room with this code or name already exists.");
      throw error;
    }
  },

  async update(actor, id, input) {
    const data = updateRoomSchema.parse(input);
    await requireCampusWide(actor, "ROOM.EDIT");
    const room = await roomRepository.getRoom(id);
    if (!room || !inCampus(actor, room)) throw notFound();
    const before = snapshot(room);
    if (data.name !== before.name) await assertNameFree(room.floor_id, data.name, id);

    await withTransaction(async (conn) => {
      await roomRepository.updateRoom(id, { ...data, updatedBy: actor.id }, conn);
      await audit(actor, conn, {
        eventType: "UPDATE",
        entityType: "rooms",
        entityId: Number(id),
        summary: before.isActive && !data.isActive ? `Room ${room.code} deactivated` : `Room ${room.code} updated`,
        oldValues: before,
        newValues: { name: data.name, isActive: data.isActive },
      });
    });
  },
};
