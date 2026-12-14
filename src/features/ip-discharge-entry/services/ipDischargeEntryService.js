import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import { ipBedService } from "@/features/ip-bed/services/ipBedService";
import { ipInvestigationService } from "@/features/ip-investigation/services/ipInvestigationService";
import { ipMedicineService } from "@/features/ip-medicine/services/ipMedicineService";
import { ipServiceService } from "@/features/ip-service/services/ipServiceService";
import { roomRentService } from "@/features/ip-room-rent/services/roomRentService";
import * as ipInpatientRepository from "@/features/ip-inpatient/repositories/ipInpatientRepository";
import { inpatientFilterSchema } from "@/features/ip-inpatient/validations/ip-inpatient-validation";
import * as ipDischargeSummaryRepository from "@/features/ip-discharge-summary/repositories/ipDischargeSummaryRepository";
import * as ipDischargeEntryRepository from "@/features/ip-discharge-entry/repositories/ipDischargeEntryRepository";
import { PAGE_SIZE } from "@/features/ip-discharge-entry/constants/discharge-entry-constants";
import { cancelAllSchema, cancelOneSchema, enterSchema, reverseSchema } from "@/features/ip-discharge-entry/validations/discharge-entry-validation";

// The discharge entry: the patient is marked discharged with a reason and a date and time, the room is checked out at once, and what is left to do becomes
// steps of its own (the discharge summary, discharge billing, the receipt). Nothing may be pending against the patient when the entry is saved: each pending
// request is cancelled by the part that owns it (its own right and audit), one at a time or all together.

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "ip_discharge_entries", ...entry }, conn);
}

const sqlTime = (date) => date.toISOString().slice(0, 23).replace("T", " ");
const FIVE_MINUTES = 5 * 60_000;

// The cancel call of each kind, by the owner of the request.
const CANCELLERS = {
  SERVICE: (actor, id, reason) => ipServiceService.cancelOrder(actor, id, { reason }),
  INVESTIGATION: (actor, id, reason) => ipInvestigationService.cancel(actor, id, { reason }),
  MEDICINE: (actor, id, reason) => ipMedicineService.stop(actor, id, { reason }),
};

async function standing(actor, admissionId, conn) {
  const admission = await ipAdmissionService.admissionForDischarge(actor, admissionId, conn);
  if (admission.status !== "ADMITTED") throw errors.validation("Only a patient who is admitted can be discharged.");
  return admission;
}

export const ipDischargeEntryService = {
  // One page of the admitted patients, with the filters of the other patient lists.
  async admitted(actor, rawFilters = {}) {
    await requirePermission(actor, "IP.DISCHARGE.VIEW");
    const filters = inpatientFilterSchema.parse(rawFilters ?? {});
    const campusId = actor.activeCampusId;
    const [{ rows, total }, wards, doctors] = await Promise.all([
      ipInpatientRepository.listInpatients(campusId, filters, { limit: PAGE_SIZE, offset: (filters.page - 1) * PAGE_SIZE }),
      ipInpatientRepository.listWardRooms(campusId),
      ipInpatientRepository.listDoctorsWithInpatients(campusId),
    ]);
    return { rows, total, page: filters.page, pageSize: PAGE_SIZE, filters, wards, doctors, canEnter: hasPermission(actor, "IP.DISCHARGE.COMPLETE.ADD") };
  },

  // The entries whose steps are still open (or all), for the "Discharged - pending" tab.
  async entries(actor, { step = "open", page = 1 } = {}) {
    await requirePermission(actor, "IP.DISCHARGE.VIEW");
    const p = Math.max(1, Number(page) || 1);
    const { rows, total } = await ipDischargeEntryRepository.listEntries(actor.activeCampusId, { step: step === "all" ? "all" : "open" }, { limit: PAGE_SIZE, offset: (p - 1) * PAGE_SIZE });
    return { rows, total, page: p, pageSize: PAGE_SIZE, canReverse: hasPermission(actor, "IP.DISCHARGE.COMPLETE.ADD") };
  },

  // What stands against one admitted patient (for the modal): the pending requests and the patient's details.
  async pending(actor, admissionId) {
    await requirePermission(actor, "IP.DISCHARGE.VIEW");
    const admission = await ipAdmissionService.admissionForDischarge(actor, admissionId);
    const patient = await ipInpatientRepository.getInpatient(actor.activeCampusId, admission.id);
    if (!patient || patient.status !== "ADMITTED") throw errors.notFound("Inpatient not found.");
    const items = await ipDischargeEntryRepository.pendingRequests(admission.id);
    return { patient, items, admittedAt: patient.admittedAt, rights: { enter: hasPermission(actor, "IP.DISCHARGE.COMPLETE.ADD") } };
  },

  // Cancels one pending request, with the reason. The owner of the request checks its own right.
  async cancelPending(actor, admissionId, input) {
    const data = cancelOneSchema.parse(input);
    const admission = await ipAdmissionService.admissionForDischarge(actor, admissionId);
    const items = await ipDischargeEntryRepository.pendingRequests(admission.id);
    if (!items.some((i) => i.kind === data.kind && i.id === data.id)) throw errors.validation("This request is no longer pending.");
    await CANCELLERS[data.kind](actor, data.id, data.reason);
    return { admissionId: admission.id };
  },

  // Cancels every pending request of the patient, one by one; stops at the first that is refused (the earlier ones stay cancelled, and are audited).
  async cancelAllPending(actor, admissionId, input) {
    const data = cancelAllSchema.parse(input);
    const admission = await ipAdmissionService.admissionForDischarge(actor, admissionId);
    const items = await ipDischargeEntryRepository.pendingRequests(admission.id);
    let cancelled = 0;
    for (const item of items) {
      await CANCELLERS[item.kind](actor, item.id, data.reason);
      cancelled += 1;
    }
    return { admissionId: admission.id, cancelled };
  },

  // The discharge entry. In one transaction: the room rent is worked out up to the discharge time, the bed is released, the admission is marked discharged and
  // the entry is saved with its steps pending. Refused while any request is still pending.
  async enter(actor, admissionId, input) {
    await requirePermission(actor, "IP.DISCHARGE.COMPLETE.ADD");
    const data = enterSchema.parse(input);
    return withTransaction(async (conn) => {
      const admission = await standing(actor, admissionId, conn);
      if (await ipDischargeEntryRepository.getLive(admission.id, conn)) throw errors.conflict("A discharge entry already exists for this admission.");
      const pending = await ipDischargeEntryRepository.pendingRequests(admission.id, conn);
      if (pending.length > 0) throw errors.validation(`${pending.length} request${pending.length === 1 ? " is" : "s are"} still pending. Cancel ${pending.length === 1 ? "it" : "them"} first.`);
      if (data.dischargedAt.getTime() < new Date(admission.admittedAt).getTime()) throw errors.validation("The discharge cannot be before the admission.");
      if (data.dischargedAt.getTime() > Date.now() + FIVE_MINUTES) throw errors.validation("The discharge date and time cannot be in the future.");

      await roomRentService.finalizeInTransaction(actor, conn, admission.id, data.dischargedAt);
      await ipBedService.releaseForDischarge(actor, conn, admission.id);
      await ipAdmissionService.markDischarged(actor, conn, admission.id, { type: data.type, at: sqlTime(data.dischargedAt) });
      const summary = await ipDischargeSummaryRepository.getByAdmission(admission.id, conn);
      const id = await ipDischargeEntryRepository.insert({ campusId: actor.activeCampusId, admissionId: admission.id, type: data.type, typeNote: data.typeNote, dischargedAt: sqlTime(data.dischargedAt), summaryStatus: summary?.status === "APPROVED" ? "APPROVED" : "PENDING", enteredBy: actor.id }, conn);
      await audit(actor, conn, { eventType: "IP_DISCHARGE_ENTERED", entityId: id, summary: `${admission.ipNo} discharged (${data.type})`, newValues: { admissionId: admission.id, type: data.type, dischargedAt: data.dischargedAt.toISOString() } });
      return { id, admissionId: admission.id, ipNo: admission.ipNo };
    });
  },

  // An entry made by mistake: reversed with a reason while no discharge bill has been made. The admission stands again (the bed is not taken back: give
  // one again from the bed board) and a summary approved after the entry goes back to a draft.
  async reverse(actor, admissionId, input) {
    await requirePermission(actor, "IP.DISCHARGE.COMPLETE.ADD");
    const data = reverseSchema.parse(input);
    return withTransaction(async (conn) => {
      const admission = await ipAdmissionService.admissionForDischarge(actor, admissionId, conn);
      const entry = await ipDischargeEntryRepository.getLive(admission.id, conn, { forUpdate: true });
      if (!entry) throw errors.validation("There is no discharge entry to reverse.");
      if (entry.billingStatus !== "PENDING") throw errors.validation("The discharge bill is already made, so the entry cannot be reversed.");
      if (!(await ipDischargeEntryRepository.markReversed(entry.id, { userId: actor.id, reason: data.reason }, conn))) throw errors.conflict("This entry was just changed by someone else.");
      await ipAdmissionService.reopenDischarged(actor, conn, admission.id);
      await ipDischargeSummaryRepository.reopen(admission.id, conn);
      await audit(actor, conn, { eventType: "IP_DISCHARGE_ENTRY_REVERSED", entityId: entry.id, summary: `Discharge entry of ${admission.ipNo} reversed`, oldValues: { type: entry.type }, newValues: { reason: data.reason } });
      return { id: entry.id, admissionId: admission.id };
    });
  },
};
