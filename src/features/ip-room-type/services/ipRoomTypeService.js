import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import * as ipRoomTypeRepository from "@/features/ip-room-type/repositories/ipRoomTypeRepository";
import { createRoomTypeSchema, updateRoomTypeSchema } from "@/features/ip-room-type/validations/ip-room-type-validation";

// The one owner of room types and their base rates (all payers, whole room type). A room type charges several heads (procedure categories); a rate is never
// changed: a new rate is a new row from a date. A head taken off the form gets a 0.00 row from the date, because history is never deleted.
// Order inside every write: permission -> validate -> business rules -> one transaction (rows + audit).

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "room_types", ...entry }, conn);
}

const notFound = () => errors.notFound("Room type not found.");

// The base rate of each head in force on a date: Map(categoryId -> row). `rows` is newest first.
function inForce(rows, onDate) {
  const map = new Map();
  for (const r of rows) if (r.effectiveFrom <= onDate && !map.has(r.categoryId)) map.set(r.categoryId, r);
  return map;
}

const zero = (v) => Number(v) === 0;

// Writes the rows a submitted grid needs from `effectiveFrom` and returns what changed (for the audit).
async function writeRates(actor, roomTypeId, data, conn) {
  const existing = await ipRoomTypeRepository.listBaseRates(roomTypeId, conn);
  const current = inForce(existing, data.effectiveFrom);
  const submitted = new Set(data.rates.map((r) => r.categoryId));
  const changes = [];
  const put = async (categoryId, dayRate, hourlyRate) => {
    await ipRoomTypeRepository.insertRate({ campusId: actor.activeCampusId, roomTypeId, categoryId, dayRate, hourlyRate, effectiveFrom: data.effectiveFrom, createdBy: actor.id }, conn);
    changes.push({ categoryId, dayRate, hourlyRate });
  };
  for (const r of data.rates) {
    const now = current.get(r.categoryId);
    if (now && Number(now.dayRate) === Number(r.dayRate) && Number(now.hourlyRate) === Number(r.hourlyRate)) continue;
    await put(r.categoryId, r.dayRate, r.hourlyRate);
  }
  for (const [categoryId, row] of current) if (!submitted.has(categoryId) && !(zero(row.dayRate) && zero(row.hourlyRate))) await put(categoryId, "0.00", "0.00");
  return changes;
}

async function checkRates(actor, data, conn) {
  const ids = data.rates.map((r) => r.categoryId);
  const valid = new Set(await ipRoomTypeRepository.activeCategoryIds(actor.activeCampusId, ids, conn));
  if (ids.some((id) => !valid.has(id))) throw errors.validation("Choose active procedure categories of this campus as the charge heads.");
  const roomRent = await ipRoomTypeRepository.getRoomRentCategoryId(actor.activeCampusId, conn);
  if (roomRent !== null && !ids.includes(roomRent)) throw errors.validation("A room type needs the Room rent head.");
}

const duplicate = (error) => {
  if (isDuplicateEntryError(error)) throw errors.conflict("A room type with this code or name exists, or a rate for that head and date already exists. Choose another date.");
  throw error;
};

export const ipRoomTypeService = {
  async list(actor) {
    await requirePermission(actor, "IP.ROOMTYPE.VIEW");
    return { items: await ipRoomTypeRepository.listRoomTypes(actor.activeCampusId), canAdd: hasPermission(actor, "IP.ROOMTYPE.ADD"), canEdit: hasPermission(actor, "IP.ROOMTYPE.EDIT") };
  },

  // The active room types, for the pickers of beds, the admission request and the tariff.
  async options(actor) {
    await requirePermission(actor, "IP.ROOMTYPE.VIEW");
    return ipRoomTypeRepository.listActive(actor.activeCampusId);
  },

  // The active room types of the actor's campus, for a service that has already checked its own right (beds, the admission request): no right of the
  // Room types page is needed to choose a room type for a bed.
  async activeOptions(actor) {
    return ipRoomTypeRepository.listActive(actor.activeCampusId);
  },

  // The charge heads the grid can pick from, and the head that must always be there.
  async formData(actor) {
    await requirePermission(actor, "IP.ROOMTYPE.VIEW");
    const [categories, roomRentCategoryId] = await Promise.all([ipRoomTypeRepository.listCategories(actor.activeCampusId), ipRoomTypeRepository.getRoomRentCategoryId(actor.activeCampusId)]);
    return { categories, roomRentCategoryId, today: todayInClinic() };
  },

  // One room type with the rate of each head in force today, the rates still to start, and the history.
  async get(actor, id) {
    await requirePermission(actor, "IP.ROOMTYPE.VIEW");
    const roomType = Number.isInteger(Number(id)) && Number(id) > 0 ? await ipRoomTypeRepository.getRoomType(Number(id)) : null;
    if (!roomType || roomType.campusId !== Number(actor.activeCampusId)) throw notFound();
    const today = todayInClinic();
    const history = await ipRoomTypeRepository.listBaseRates(roomType.id);
    const current = [...inForce(history, today).values()].filter((r) => !(zero(r.dayRate) && zero(r.hourlyRate)));
    return { ...roomType, rates: current, upcoming: history.filter((r) => r.effectiveFrom > today), history: history.slice(0, 60), bedCount: await ipRoomTypeRepository.countActiveBeds(roomType.id) };
  },

  async create(actor, input) {
    await requirePermission(actor, "IP.ROOMTYPE.ADD");
    const data = createRoomTypeSchema.parse(input);
    try {
      return await withTransaction(async (conn) => {
        await checkRates(actor, data, conn);
        const id = await ipRoomTypeRepository.insertRoomType({ ...data, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        const changes = await writeRates(actor, id, data, conn);
        await audit(actor, conn, { eventType: "IP_ROOM_TYPE_CREATED", entityId: id, summary: `Room type ${data.code} created`, newValues: { code: data.code, name: data.name, shortName: data.shortName, isIcu: data.isIcu, effectiveFrom: data.effectiveFrom, rates: changes } });
        return { id };
      });
    } catch (error) {
      return duplicate(error);
    }
  },

  async update(actor, id, input) {
    await requirePermission(actor, "IP.ROOMTYPE.EDIT");
    const data = updateRoomTypeSchema.parse(input);
    if (data.effectiveFrom < todayInClinic()) throw errors.validation("The rates cannot apply from a past date.");
    try {
      return await withTransaction(async (conn) => {
        const roomType = await ipRoomTypeRepository.lockRoomType(Number(id), conn);
        if (!roomType || roomType.campusId !== Number(actor.activeCampusId)) throw notFound();
        if (roomType.isActive && !data.isActive) {
          const beds = await ipRoomTypeRepository.countActiveBeds(roomType.id, conn);
          if (beds > 0) throw errors.conflict(`${beds} active bed${beds === 1 ? " uses" : "s use"} this room type. Move or deactivate them first.`);
        }
        await checkRates(actor, data, conn);
        await ipRoomTypeRepository.updateRoomType(roomType.id, { ...data, updatedBy: actor.id }, conn);
        const changes = await writeRates(actor, roomType.id, data, conn);
        await audit(actor, conn, {
          eventType: "IP_ROOM_TYPE_UPDATED",
          entityId: roomType.id,
          summary: `Room type ${roomType.code} updated`,
          oldValues: { name: roomType.name, shortName: roomType.shortName, isIcu: roomType.isIcu, isActive: roomType.isActive },
          newValues: { name: data.name, shortName: data.shortName, isIcu: data.isIcu, isActive: data.isActive, effectiveFrom: data.effectiveFrom, rates: changes },
        });
        return { id: roomType.id };
      });
    } catch (error) {
      return duplicate(error);
    }
  },
};
