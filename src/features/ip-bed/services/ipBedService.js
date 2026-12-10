import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as ipBedRepository from "@/features/ip-bed/repositories/ipBedRepository";
import * as ipRoomTypeRepository from "@/features/ip-room-type/repositories/ipRoomTypeRepository";
import { BED_LABELS } from "@/features/ip-bed/constants/ip-bed-constants";
import { allocateSchema, bedStatusSchema, createBedSchema, transferSchema, updateBedSchema } from "@/features/ip-bed/validations/ip-bed-validation";

// The one owner of beds and bed allocations. A bed is OCCUPIED only through an allocation (made here, in the same transaction as the admission or the
// transfer) and leaves OCCUPIED only when the patient moves (the old bed goes to CLEANING) or the admission is cancelled (the bed is AVAILABLE again).
// Order inside every write: permission -> validate -> business rules -> one transaction (rows + status + audit). Nothing is deleted.

const bedNotFound = () => new AppError("Bed not found.", { code: "BED_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "beds", ...entry }, conn);
}

// A bed of another campus does not exist for this user.
async function loadBed(actor, id, conn) {
  const bed = conn ? await ipBedRepository.lockBed(id, conn) : await ipBedRepository.getBed(id);
  if (!bed || bed.campusId !== Number(actor.activeCampusId)) throw bedNotFound();
  return bed;
}

// The room type chosen for a bed: an active one of this campus.
async function activeRoomType(actor, roomTypeId, conn) {
  const type = await ipRoomTypeRepository.getRoomType(roomTypeId, conn);
  if (!type || type.campusId !== Number(actor.activeCampusId) || !type.isActive) throw errors.validation("Choose an active room type.");
  return type;
}

const where = (bed) => `${bed.buildingName} / ${bed.floorName} / ${bed.roomName} / bed ${bed.bedNo}`;

// Puts an admission in a bed: inside the caller's transaction (the admission form calls it too). The bed must be AVAILABLE and active; the admission must
// stand and must not already lie in a bed.
async function allocateIn(actor, conn, { admissionId, bedId, note = null }) {
  const admission = await ipBedRepository.lockAdmissionForBed(admissionId, conn);
  if (!admission || admission.campusId !== Number(actor.activeCampusId)) throw errors.validation("Admission not found.");
  if (admission.status !== "ADMITTED") throw errors.validation("A bed can only be given to an admission that stands.");
  if (await ipBedRepository.getOpenAllocation(admissionId, conn)) throw errors.conflict(`${admission.ipNo} already has a bed. Use Transfer to move the patient.`);
  const bed = await loadBed(actor, bedId, conn);
  if (!bed.isActive) throw errors.validation("That bed is not in use.");
  if (bed.status !== "AVAILABLE") throw errors.conflict(`That bed is ${BED_LABELS.status[bed.status].toLowerCase()}, not available.`);
  const allocationId = await ipBedRepository.insertAllocation({ campusId: actor.activeCampusId, admissionId, bedId, category: bed.category, roomTypeId: bed.roomTypeId, allocatedBy: actor.id, note }, conn);
  await ipBedRepository.setBedStatus(bedId, { status: "OCCUPIED", note: null, userId: actor.id }, conn);
  await audit(actor, conn, { eventType: "BED_ALLOCATED", entityId: bedId, summary: `Admission ${admission.ipNo} given ${where(bed)}`, newValues: { admissionId, bedId, roomTypeId: bed.roomTypeId, allocationId } });
  return { allocationId, bed, ipNo: admission.ipNo };
}

// The move of a patient to another bed, inside the caller's transaction. `shiftedAt` is the instant the patient moved (null = now).
async function shiftIn(actor, conn, { admissionId, bedId, reason, shiftedAt = null }) {
  const admission = await ipBedRepository.lockAdmissionForBed(admissionId, conn);
  if (!admission || admission.campusId !== Number(actor.activeCampusId)) throw errors.validation("Admission not found.");
  if (admission.status !== "ADMITTED") throw errors.validation("Only an admission that stands can be moved.");
  const current = await ipBedRepository.getOpenAllocation(admission.id, conn);
  if (!current) throw errors.validation(`${admission.ipNo} has no bed yet. Use Allocate.`);
  if (current.bedId === bedId) throw errors.validation("The patient is already in that bed.");
  if (shiftedAt) {
    if (shiftedAt.getTime() > Date.now() + 60000) throw errors.validation("The time of the move cannot be in the future.");
    if (current.allocatedAt && shiftedAt.getTime() < new Date(current.allocatedAt).getTime()) throw errors.validation("The patient had not yet reached the current bed at that time. Choose a later time.");
  }
  const target = await loadBed(actor, bedId, conn);
  if (!target.isActive) throw errors.validation("That bed is not in use.");
  if (target.status !== "AVAILABLE") throw errors.conflict(`That bed is ${BED_LABELS.status[target.status].toLowerCase()}, not available.`);
  const from = await loadBed(actor, current.bedId, conn);
  await ipBedRepository.closeAllocation(current.id, { userId: actor.id, reason: "TRANSFER", note: reason, ...(shiftedAt ? { releasedAt: shiftedAt } : {}) }, conn);
  await ipBedRepository.setBedStatus(from.id, { status: "CLEANING", note: null, userId: actor.id }, conn);
  const allocationId = await ipBedRepository.insertAllocation({ campusId: actor.activeCampusId, admissionId: admission.id, bedId: target.id, category: target.category, roomTypeId: target.roomTypeId, allocatedBy: actor.id, note: null, ...(shiftedAt ? { allocatedAt: shiftedAt } : {}) }, conn);
  await ipBedRepository.setBedStatus(target.id, { status: "OCCUPIED", note: null, userId: actor.id }, conn);
  await audit(actor, conn, {
    eventType: "BED_TRANSFERRED",
    entityId: target.id,
    summary: `Admission ${admission.ipNo} moved from ${where(from)} to ${where(target)}`,
    newValues: { admissionId: admission.id, fromBedId: from.id, toBedId: target.id, fromRoomTypeId: from.roomTypeId, toRoomTypeId: target.roomTypeId, reason, allocationId },
  });
  const shape = (b) => ({ id: b.id, roomTypeId: b.roomTypeId, roomTypeName: b.roomTypeName, category: b.category, roomName: b.roomName, bedNo: b.bedNo, label: where(b) });
  return { allocationId, from: shape(from), to: shape(target) };
}

export const ipBedService = {
  // The bed board: every active bed with where it is and who lies in it, and the count per status. Reading it is not audited (no clinical data: the
  // IP number and the patient's name are what the ward desk needs).
  async board(actor) {
    await requirePermission(actor, "IP.BED.VIEW");
    const [beds, counts] = await Promise.all([ipBedRepository.listBeds(actor.activeCampusId), ipBedRepository.countsByStatus(actor.activeCampusId)]);
    return { beds, counts };
  },

  // The setup page: every bed (inactive too) and the rooms a bed can be added to.
  async setup(actor) {
    await requirePermission(actor, "IP.BED.VIEW");
    const [beds, rooms] = await Promise.all([ipBedRepository.listBeds(actor.activeCampusId, { includeInactive: true }), hasPermission(actor, "IP.BED.ADD") ? ipBedRepository.listRooms(actor.activeCampusId) : []]);
    return { beds, rooms, roomTypes: await ipRoomTypeRepository.listActive(actor.activeCampusId) };
  },

  async addBed(actor, input) {
    await requirePermission(actor, "IP.BED.ADD");
    const data = createBedSchema.parse(input);
    if (!(await ipBedRepository.getRoomOfCampus(actor.activeCampusId, data.roomId))) throw errors.validation("Choose an active room of this campus.");
    try {
      return await withTransaction(async (conn) => {
        const type = await activeRoomType(actor, data.roomTypeId, conn);
        const id = await ipBedRepository.insertBed({ roomId: data.roomId, bedNo: data.bedNo, roomTypeId: type.id, category: type.code, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "BED_CREATED", entityId: id, summary: `Bed ${data.bedNo} created`, newValues: { roomId: data.roomId, bedNo: data.bedNo, roomTypeId: type.id } });
        return { id };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("That room already has a bed with this number.");
      throw error;
    }
  },

  // Changes a bed's category or deactivates it. Not while a patient lies in it or it is reserved.
  async updateBed(actor, id, input) {
    await requirePermission(actor, "IP.BED.EDIT");
    const data = updateBedSchema.parse(input);
    return withTransaction(async (conn) => {
      const bed = await loadBed(actor, id, conn);
      if (bed.status === "OCCUPIED" || bed.status === "RESERVED") throw errors.conflict(`A bed that is ${BED_LABELS.status[bed.status].toLowerCase()} cannot be changed. Move the patient or free the bed first.`);
      if (!data.isActive && bed.status !== "AVAILABLE") throw errors.conflict("Only an available bed can be deactivated.");
      // A bed keeps its room type when the form sends the same one, even if that type has been deactivated since.
      const type = data.roomTypeId === bed.roomTypeId ? { id: bed.roomTypeId, code: bed.category } : await activeRoomType(actor, data.roomTypeId, conn);
      if (type.id === bed.roomTypeId && bed.isActive === data.isActive) return { id: bed.id };
      await ipBedRepository.updateBed(bed.id, { roomTypeId: type.id, category: type.code, isActive: data.isActive, updatedBy: actor.id }, conn);
      await audit(actor, conn, {
        eventType: bed.isActive && !data.isActive ? "BED_DEACTIVATED" : "BED_UPDATED",
        entityId: bed.id,
        summary: `Bed ${bed.bedNo} ${bed.isActive && !data.isActive ? "deactivated" : "updated"}`,
        oldValues: { roomTypeId: bed.roomTypeId, isActive: bed.isActive },
        newValues: { roomTypeId: type.id, isActive: data.isActive },
      });
      return { id: bed.id };
    });
  },

  // Sets a bed's status by hand: Available, Reserved, Cleaning, Maintenance or Blocked. An occupied bed is not touched (its patient moves or leaves first).
  async setStatus(actor, id, input) {
    await requirePermission(actor, "IP.BED.EDIT");
    const data = bedStatusSchema.parse(input);
    return withTransaction(async (conn) => {
      const bed = await loadBed(actor, id, conn);
      if (!bed.isActive) throw errors.validation("That bed is not in use.");
      if (bed.status === "OCCUPIED") throw errors.conflict("A patient lies in this bed. Transfer the patient first.");
      if (bed.status === data.status && (bed.statusNote ?? null) === (data.note ?? null)) return { id: bed.id };
      await ipBedRepository.setBedStatus(bed.id, { status: data.status, note: data.status === "AVAILABLE" ? null : data.note, userId: actor.id }, conn);
      await audit(actor, conn, { eventType: "BED_STATUS_CHANGED", entityId: bed.id, summary: `Bed ${bed.bedNo}: ${BED_LABELS.status[bed.status]} -> ${BED_LABELS.status[data.status]}`, oldValues: { status: bed.status }, newValues: { status: data.status, note: data.note } });
      return { id: bed.id };
    });
  },

  // For the pickers: the available beds (to allocate or transfer to), and the admissions that stand with no bed.
  async availableBeds(actor) {
    await requirePermission(actor, "IP.BEDALLOC.ADD");
    const beds = await ipBedRepository.listBeds(actor.activeCampusId);
    return beds.filter((b) => b.status === "AVAILABLE").map((b) => ({ id: b.id, label: `${b.buildingName} / ${b.floorName} / ${b.roomName} · bed ${b.bedNo} · ${b.roomTypeName}`, roomTypeId: b.roomTypeId }));
  },
  // For the room shift screen (it has checked its own right): the beds a patient can be moved to now.
  async availableForShift(actor) {
    const beds = await ipBedRepository.listBeds(actor.activeCampusId);
    return beds.filter((b) => b.status === "AVAILABLE").map((b) => ({ id: b.id, roomTypeId: b.roomTypeId, roomTypeName: b.roomTypeName, category: b.category, roomName: b.roomName, bedNo: b.bedNo, label: `${b.buildingName} / ${b.floorName} / ${b.roomName} · bed ${b.bedNo}` }));
  },
  // Every active bed with where it is and its status, for the admission form's bed picker (only an available one can be chosen).
  async bedsForPicker(actor) {
    await requirePermission(actor, "IP.BEDALLOC.ADD");
    const beds = await ipBedRepository.listBeds(actor.activeCampusId);
    return beds.map((b) => ({ id: b.id, bedNo: b.bedNo, roomTypeId: b.roomTypeId, categoryLabel: b.roomTypeName, status: b.status, statusNote: b.statusNote, roomId: b.roomId, roomName: b.roomName, floorName: b.floorName, buildingName: b.buildingName }));
  },
  async admissionsWithoutBed(actor) {
    await requirePermission(actor, "IP.BEDALLOC.ADD");
    return ipBedRepository.listAdmissionsWithoutBed(actor.activeCampusId);
  },

  async allocate(actor, input) {
    await requirePermission(actor, "IP.BEDALLOC.ADD");
    const data = allocateSchema.parse(input);
    try {
      return await withTransaction(async (conn) => {
        const { allocationId } = await allocateIn(actor, conn, data);
        return { allocationId };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("That bed or that admission was just given a bed by someone else. Refresh and try again.");
      throw error;
    }
  },

  // Called by the IP admission service inside its transaction: gives the new admission a bed straight away.
  async allocateInTransaction(actor, conn, { admissionId, bedId }) {
    await requirePermission(actor, "IP.BEDALLOC.ADD");
    return allocateIn(actor, conn, { admissionId, bedId });
  },

  // Moves the patient to another available bed. The old bed goes to CLEANING; the old stay stays on the record with its category and the reason.
  async transfer(actor, input) {
    await requirePermission(actor, "IP.BEDALLOC.ADD");
    const data = transferSchema.parse(input);
    try {
      return await withTransaction(async (conn) => {
        const { allocationId } = await shiftIn(actor, conn, data);
        return { allocationId };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("That bed was just given to someone else. Refresh and try again.");
      throw error;
    }
  },

  // For the room shift service, inside its transaction (it has checked its own rights and validated): the same move, at the time the patient really moved
  // (a Date; null = now). Refused when that time is in the future or before the current stay began. Returns the new stay and both beds.
  async shiftInTransaction(actor, conn, { admissionId, bedId, reason, shiftedAt = null }) {
    return shiftIn(actor, conn, { admissionId, bedId, reason, shiftedAt });
  },

  // Called by the IP admission service inside the cancellation: frees the bed of a cancelled admission (it is AVAILABLE again: nobody lay in it).
  async releaseForCancelledAdmission(actor, conn, admissionId) {
    const current = await ipBedRepository.getOpenAllocation(admissionId, conn);
    if (!current) return null;
    await ipBedRepository.closeAllocation(current.id, { userId: actor.id, reason: "CANCELLED" }, conn);
    await ipBedRepository.setBedStatus(current.bedId, { status: "AVAILABLE", note: null, userId: actor.id }, conn);
    await audit(actor, conn, { eventType: "BED_RELEASED", entityId: current.bedId, summary: "Bed freed: the admission was cancelled", newValues: { admissionId, bedId: current.bedId } });
    return current.bedId;
  },

  // Called by the discharge service inside the completion: the stay ends and the bed goes to CLEANING (it is not available until the ward says so).
  async releaseForDischarge(actor, conn, admissionId) {
    const current = await ipBedRepository.getOpenAllocation(admissionId, conn);
    if (!current) return null;
    await ipBedRepository.closeAllocation(current.id, { userId: actor.id, reason: "DISCHARGE" }, conn);
    await ipBedRepository.setBedStatus(current.bedId, { status: "CLEANING", note: null, userId: actor.id }, conn);
    await audit(actor, conn, { eventType: "BED_RELEASED", entityId: current.bedId, summary: "Bed released: the patient was discharged", newValues: { admissionId, bedId: current.bedId } });
    return current.bedId;
  },

  // Where an admission lies now and where it lay (the caller has already checked the right to see the admission).
  async forAdmission(admissionId) {
    const stays = await ipBedRepository.listAllocations(admissionId);
    return { current: stays.find((s) => !s.releasedAt) ?? null, stays };
  },
};
