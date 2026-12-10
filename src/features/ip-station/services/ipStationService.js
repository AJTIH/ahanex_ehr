import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as ipStationRepository from "@/features/ip-station/repositories/ipStationRepository";
import { createStationSchema, updateStationSchema } from "@/features/ip-station/validations/ip-station-validation";

// The one owner of nursing stations and their rooms. A station is a fixed group of rooms mapped to a department; a room is in one station only.
// Order inside every write: permission -> validate -> business rules -> one transaction (rows + audit). Nothing is deleted.

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "ip_nursing_stations", ...entry }, conn);
}

// The department and every room must belong to this campus, and no room may already be in another station.
async function checkTargets(actor, data, exceptStationId, conn) {
  if (!(await ipStationRepository.getDepartmentOfCampus(actor.activeCampusId, data.departmentId, conn))) throw errors.validation("Choose an active department of this campus.");
  const valid = new Set(await ipStationRepository.activeRoomIdsOfCampus(actor.activeCampusId, data.roomIds, conn));
  if (data.roomIds.some((roomId) => !valid.has(roomId))) throw errors.validation("Choose active rooms of this campus.");
  const taken = await ipStationRepository.roomsTakenElsewhere(data.roomIds, exceptStationId, conn);
  if (taken.length > 0) throw errors.conflict(`${taken.map((t) => `${t.roomName} is already in ${t.stationName}`).join("; ")}. Take it out of that station first.`);
}

const duplicate = (error) => {
  if (isDuplicateEntryError(error)) throw errors.conflict("A station with this code or name exists, or a room is already in another station.");
  throw error;
};

export const ipStationService = {
  // The master page: every station with its rooms, the departments and the rooms still free.
  async list(actor) {
    await requirePermission(actor, "IP.STATION.VIEW");
    const canAdd = hasPermission(actor, "IP.STATION.ADD");
    const canEdit = hasPermission(actor, "IP.STATION.EDIT");
    const [stations, departments, freeRooms] = await Promise.all([
      ipStationRepository.listStations(actor.activeCampusId),
      canAdd || canEdit ? ipStationRepository.listDepartments(actor.activeCampusId) : [],
      canAdd || canEdit ? ipStationRepository.listFreeRooms(actor.activeCampusId) : [],
    ]);
    return { stations, departments, freeRooms, canAdd, canEdit };
  },

  async create(actor, input) {
    await requirePermission(actor, "IP.STATION.ADD");
    const data = createStationSchema.parse(input);
    try {
      return await withTransaction(async (conn) => {
        await checkTargets(actor, data, null, conn);
        const id = await ipStationRepository.insertStation({ ...data, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await ipStationRepository.replaceRooms(id, data.roomIds, actor.id, conn);
        await audit(actor, conn, { eventType: "IP_STATION_CREATED", entityId: id, summary: `Nursing station ${data.code} created`, newValues: { code: data.code, name: data.name, departmentId: data.departmentId, roomIds: data.roomIds, isActive: data.isActive } });
        return { id };
      });
    } catch (error) {
      return duplicate(error);
    }
  },

  async update(actor, id, input) {
    await requirePermission(actor, "IP.STATION.EDIT");
    const data = updateStationSchema.parse(input);
    try {
      return await withTransaction(async (conn) => {
        const station = await ipStationRepository.lockStation(id, conn);
        if (!station || station.campusId !== Number(actor.activeCampusId)) throw errors.notFound("Nursing station not found.");
        await checkTargets(actor, data, station.id, conn);
        const oldRoomIds = await ipStationRepository.listStationRoomIds(station.id, conn);
        await ipStationRepository.updateStation(station.id, { ...data, updatedBy: actor.id }, conn);
        await ipStationRepository.replaceRooms(station.id, data.roomIds, actor.id, conn);
        await audit(actor, conn, {
          eventType: "IP_STATION_UPDATED",
          entityId: station.id,
          summary: `Nursing station ${station.code} updated`,
          oldValues: { name: station.name, departmentId: station.departmentId, roomIds: oldRoomIds, isActive: station.isActive },
          newValues: { name: data.name, departmentId: data.departmentId, roomIds: data.roomIds, isActive: data.isActive },
        });
        return { id: station.id };
      });
    } catch (error) {
      return duplicate(error);
    }
  },
};
