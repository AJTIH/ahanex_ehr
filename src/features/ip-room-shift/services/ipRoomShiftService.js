import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import { ipBedService } from "@/features/ip-bed/services/ipBedService";
import * as ipDischargeRepository from "@/features/ip-discharge/repositories/ipDischargeRepository";
import { roomRentService } from "@/features/ip-room-rent/services/roomRentService";
import { STATE_MESSAGES } from "@/features/ip-room-shift/constants/room-shift-constants";
import * as ipRoomShiftRepository from "@/features/ip-room-shift/repositories/ipRoomShiftRepository";
import { afterStays, rentChange, shiftTimeProblem } from "@/features/ip-room-shift/rules/room-shift-rules";
import { shiftSchema, shiftedAtOf } from "@/features/ip-room-shift/validations/room-shift-validation";

// Room shift: moves an admitted patient to another available bed at the time the patient really moved and reprices the rent from that day, in one transaction.
// The bed service stays the only writer of beds and stays, the room rent service the only writer of rent lines; this service checks the rights and the state.

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "ip_admissions", ...entry }, conn);
}

export const ipRoomShiftService = {
  // The screen for an IP number or a UHID of a patient admitted now. With a bed (and a time) it also previews the rent effect. Reading it is audited.
  async byNumber(actor, rawNumber, { bedId = null, shiftedDate = "", shiftedTime = "" } = {}) {
    await requirePermission(actor, "IP.ROOMSHIFT.VIEW");
    const number = String(rawNumber ?? "").trim().toUpperCase();
    if (!number) return { found: false };
    const patient = await ipRoomShiftRepository.findByNumber(actor.activeCampusId, number);
    if (!patient) return { found: false, number };
    const rights = { save: hasPermission(actor, "IP.ROOMSHIFT.ADD"), backdate: hasPermission(actor, "IP.ROOMSHIFT.BACKDATE.ADD") };
    const today = todayInClinic();
    const [bed, discharge] = await Promise.all([ipBedService.forAdmission(patient.admissionId), ipDischargeRepository.getLive(patient.admissionId)]);
    const state = !bed.current ? "NO_BED" : discharge ? "DISCHARGING" : "OPEN";
    const { ip } = await getRequestContext();
    await auditService.recordSafe({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "ip_admissions", entityId: patient.admissionId, eventType: "IP_ROOM_SHIFT_VIEWED", summary: `Rooms of ${patient.ipNo} opened for a shift` });
    if (state !== "OPEN") return { found: true, state, message: STATE_MESSAGES[state], patient, current: bed.current, stays: bed.stays, rights, today };

    const free = await ipBedService.availableForShift(actor);
    const rates = await roomRentService.dayRates(actor, { beds: [{ id: bed.current.bedId, roomTypeId: bed.current.roomTypeId }, ...free], payer: patient.insuranceType, onDate: today });
    const beds = free.map((b) => ({ ...b, dayRate: rates[b.id] }));
    const result = { found: true, state, patient, current: { ...bed.current, dayRate: rates[bed.current.bedId] }, stays: bed.stays, beds, rights, today, preview: null, previewError: null };
    if (bedId === null) return result;

    const to = beds.find((b) => b.id === Number(bedId));
    const shiftedAt = shiftedAtOf({ shiftedDate, shiftedTime });
    if (!to) return { ...result, previewError: "That bed is not available." };
    if (shiftedAt === undefined || (!shiftedAt && (shiftedDate || shiftedTime))) return { ...result, previewError: "Enter both the date and the time." };
    const at = shiftedAt ?? new Date();
    const problem = shiftTimeProblem(at, bed.current.allocatedAt);
    if (problem) return { ...result, previewError: problem };
    const preview = await roomRentService.previewReprice(actor, patient.admissionId, { stays: afterStays(bed.stays, to, at), fromDate: todayInClinic(at) });
    return { ...result, preview: { ...preview, change: rentChange(preview.replaced), fromDate: todayInClinic(at), needsBackdate: todayInClinic(at) < today } };
  },

  // One shift, all or nothing: the bed move and the rent repricing. A shift dated before today also needs the back-date right.
  async save(actor, input) {
    await requirePermission(actor, "IP.ROOMSHIFT.ADD");
    const data = shiftSchema.parse(input);
    const shiftedAt = data.shiftedAt ?? new Date();
    const fromDate = todayInClinic(shiftedAt);
    if (fromDate < todayInClinic()) await requirePermission(actor, "IP.ROOMSHIFT.BACKDATE.ADD");
    try {
      return await withTransaction(async (conn) => {
        const admission = await ipAdmissionService.admissionForDischarge(actor, data.admissionId, conn); // locks the admission
        if (admission.status !== "ADMITTED") throw errors.validation("Only a patient who is admitted can be moved.");
        if (await ipDischargeRepository.getLive(admission.id, conn)) throw errors.validation(STATE_MESSAGES.DISCHARGING);
        const before = (await ipBedService.forAdmission(admission.id)).stays;
        const moved = await ipBedService.shiftInTransaction(actor, conn, { admissionId: admission.id, bedId: data.bedId, reason: data.reason, shiftedAt });
        const rent = await roomRentService.repriceInTransaction(actor, conn, admission.id, { stays: afterStays(before, moved.to, shiftedAt), fromDate });
        const change = rentChange(rent.replaced);
        await audit(actor, conn, { eventType: "IP_ROOM_SHIFTED", entityId: admission.id, summary: `${admission.ipNo} shifted from ${moved.from.label} to ${moved.to.label}`, newValues: { admissionId: admission.id, fromBedId: moved.from.id, toBedId: moved.to.id, shiftedAt: shiftedAt.toISOString(), linesReplaced: rent.replaced.length, rentWas: change.was, rentNow: change.now } });
        return { allocationId: moved.allocationId, replaced: rent.replaced.length, change };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("That bed was just given to someone else. Refresh and try again.");
      throw error;
    }
  },
};
