import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as ipBedRepository from "@/features/ip-bed/repositories/ipBedRepository";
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
  const allocationId = await ipBedRepository.insertAllocation({ campusId: actor.activeCampusId, admissionId, bedId, category: bed.category, allocatedBy: actor.id, note }, conn);
  await ipBedRepository.setBedStatus(bedId, { status: "OCCUPIED", note: null, userId: actor.id }, conn);
  await audit(actor, conn, { eventType: "BED_ALLOCATED", entityId: bedId, summary: `Admission ${admission.ipNo} given ${where(bed)}`, newValues: { admissionId, bedId, category: bed.category, allocationId } });
  return { allocationId, bed, ipNo: admission.ipNo };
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
    return { beds, rooms };
  },

  async addBed(actor, input) {
    await requirePermission(actor, "IP.BED.ADD");
    const data = createBedSchema.parse(input);
    if (!(await ipBedRepository.getRoomOfCampus(actor.activeCampusId, data.roomId))) throw errors.validation("Choose an active room of this campus.");
    try {
      return await withTransaction(async (conn) => {
        const id = await ipBedRepository.insertBed({ ...data, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "BED_CREATED", entityId: id, summary: `Bed ${data.bedNo} created`, newValues: { roomId: data.roomId, bedNo: data.bedNo, category: data.category } });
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
      if (bed.category === data.category && bed.isActive === data.isActive) return { id: bed.id };
      await ipBedRepository.updateBed(bed.id, { ...data, updatedBy: actor.id }, conn);
      await audit(actor, conn, {
        eventType: bed.isActive && !data.isActive ? "BED_DEACTIVATED" : "BED_UPDATED",
        entityId: bed.id,
        summary: `Bed ${bed.bedNo} ${bed.isActive && !data.isActive ? "deactivated" : "updated"}`,
        oldValues: { category: bed.category, isActive: bed.isActive },
        newValues: { category: data.category, isActive: data.isActive },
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
    return beds.filter((b) => b.status === "AVAILABLE").map((b) => ({ id: b.id, label: `${b.buildingName} / ${b.floorName} / ${b.roomName} · bed ${b.bedNo} · ${BED_LABELS.category[b.category] ?? b.category}`, category: b.category }));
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
        const admission = await ipBedRepository.lockAdmissionForBed(data.admissionId, conn);
        if (!admission || admission.campusId !== Number(actor.activeCampusId)) throw errors.validation("Admission not found.");
        if (admission.status !== "ADMITTED") throw errors.validation("Only an admission that stands can be moved.");
        const current = await ipBedRepository.getOpenAllocation(admission.id, conn);
        if (!current) throw errors.validation(`${admission.ipNo} has no bed yet. Use Allocate.`);
        if (current.bedId === data.bedId) throw errors.validation("The patient is already in that bed.");
        const target = await loadBed(actor, data.bedId, conn);
        if (!target.isActive) throw errors.validation("That bed is not in use.");
        if (target.status !== "AVAILABLE") throw errors.conflict(`That bed is ${BED_LABELS.status[target.status].toLowerCase()}, not available.`);
        const from = await loadBed(actor, current.bedId, conn);
        await ipBedRepository.closeAllocation(current.id, { userId: actor.id, reason: "TRANSFER", note: data.reason }, conn);
        await ipBedRepository.setBedStatus(from.id, { status: "CLEANING", note: null, userId: actor.id }, conn);
        const allocationId = await ipBedRepository.insertAllocation({ campusId: actor.activeCampusId, admissionId: admission.id, bedId: target.id, category: target.category, allocatedBy: actor.id, note: null }, conn);
        await ipBedRepository.setBedStatus(target.id, { status: "OCCUPIED", note: null, userId: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "BED_TRANSFERRED",
          entityId: target.id,
          summary: `Admission ${admission.ipNo} moved from ${where(from)} to ${where(target)}`,
          newValues: { admissionId: admission.id, fromBedId: from.id, toBedId: target.id, fromCategory: from.category, toCategory: target.category, reason: data.reason, allocationId },
        });
        return { allocationId };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("That bed was just given to someone else. Refresh and try again.");
      throw error;
    }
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
