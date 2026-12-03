import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as doctorRepository from "@/features/doctor/repositories/doctorRepository";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import { ipBedService } from "@/features/ip-bed/services/ipBedService";
import { roomRentService } from "@/features/ip-room-rent/services/roomRentService";
import { ipBillService } from "@/features/ip-bill/services/ipBillService";
import { fromPaise } from "@/features/ip-bill/rules/bill-account-rules";
import * as ipDischargeRepository from "@/features/ip-discharge/repositories/ipDischargeRepository";
import { billingBlockers, missingClearances, missingSummary, requiredClearances } from "@/features/ip-discharge/rules/discharge-rules";
import { CLEARANCE_LABELS } from "@/features/ip-discharge/constants/discharge-constants";
import { cancelSchema, clearSchema, completeSchema, initiateSchema, summarySchema } from "@/features/ip-discharge/validations/discharge-validation";

// The one owner of the discharge: the doctor starts it and writes the summary, approves it clinically; the clearances are separate statuses (nursing, pharmacy,
// billing, insurance, belongings) so a billing delay never changes the clinical decision; the final bill is made from the finished account; completing the
// discharge finishes the room rent, releases the bed and sets the admission to DISCHARGED, all in one transaction. A patient who has left (death, LAMA,
// absconded ...) can be discharged with the other clearances still open when a person holding the override right gives the reason; that is recorded.
// Nothing is deleted: a discharge that is not going ahead is cancelled with its reason.

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "ip_discharges", ...entry }, conn);
}

const CLEAR_RIGHT = { NURSING: "IP.DISCHARGE.NURSING.ADD", BELONGINGS: "IP.DISCHARGE.NURSING.ADD", PHARMACY: "IP.DISCHARGE.PHARMACY.ADD", BILLING: "IP.DISCHARGE.BILLING.ADD", INSURANCE: "IP.DISCHARGE.BILLING.ADD" };

// The live discharge of an admission, locked, that can still change (not completed).
async function openDischarge(admissionId, conn) {
  const discharge = await ipDischargeRepository.getLive(admissionId, conn, { forUpdate: true });
  if (!discharge) throw errors.validation("No discharge has been started for this admission.");
  if (discharge.status === "COMPLETED") throw errors.validation("This patient has already been discharged.");
  return discharge;
}

// The money side of a discharge, in code: does the final bill still match the account, and what stands in the way of a billing clearance.
function billState(account, finalBill) {
  const billCurrent = Boolean(finalBill) && finalBill.netPayable === account.netPayable && finalBill.gross === account.gross;
  return { billCurrent, blockers: billingBlockers(account.paise) };
}

const medicineText = (lines) =>
  lines.map((m) => `${m.itemName} ${m.dose} (${m.route.toLowerCase()}) ${m.frequency} for ${m.durationDays} day${m.durationDays === 1 ? "" : "s"}${m.timing === "BEFORE" ? ", before food" : m.timing === "AFTER" ? ", after food" : ""}${m.instructions ? `. ${m.instructions}` : ""}`).join("\n");

export const ipDischargeService = {
  // The discharge desk: the admissions that stand (with the discharge, if started) and the patients discharged lately.
  async overview(actor) {
    await requirePermission(actor, "IP.DISCHARGE.VIEW");
    const [standing, recent] = await Promise.all([ipDischargeRepository.listStanding(actor.activeCampusId), ipDischargeRepository.listRecentlyDischarged(actor.activeCampusId)]);
    return { standing, recent, canStart: hasPermission(actor, "IP.DISCHARGE.ADD") };
  },

  // One admission's discharge: the summary, the clearances, the money state, what still stands in the way, and what the user may do.
  async forAdmission(actor, admissionId) {
    await requirePermission(actor, "IP.DISCHARGE.VIEW");
    const admission = await ipAdmissionService.admissionForDischarge(actor, admissionId);
    const discharge = await ipDischargeRepository.getLive(admission.id);
    const rights = {
      start: hasPermission(actor, "IP.DISCHARGE.ADD"),
      write: hasPermission(actor, "IP.DISCHARGE.ADD"),
      approve: hasPermission(actor, "IP.DISCHARGE.APPROVE.ADD"),
      complete: hasPermission(actor, "IP.DISCHARGE.COMPLETE.ADD"),
      override: hasPermission(actor, "IP.DISCHARGE.OVERRIDE.ADD"),
      print: hasPermission(actor, "IP.DISCHARGE.PRINT"),
      clear: Object.fromEntries(Object.entries(CLEAR_RIGHT).map(([kind, code]) => [kind, hasPermission(actor, code)])),
      makeFinalBill: hasPermission(actor, "IP.DISCHARGE.BILLING.ADD"),
      seeMoney: hasPermission(actor, "IP.BILL.VIEW"),
    };
    const base = { admission: { id: admission.id, ipNo: admission.ipNo, status: admission.status, insuranceType: admission.insuranceType, patientName: admission.patient.fullName, uhid: admission.patient.uhid, provisionalDiagnosis: admission.provisionalDiagnosis }, rights, discharge: null };
    if (!discharge) return base;

    const [clearances, work, finalBill, acct] = await Promise.all([
      ipDischargeRepository.listClearances(discharge.id),
      ipDischargeRepository.openWork(admission.id),
      ipBillService.latestFinalBill(admission.id),
      ipBillService.accountInTransaction(actor, undefined, admission.id),
    ]);
    const state = billState(acct.account, finalBill);
    const given = clearances.map((c) => c.kind);
    return {
      ...base,
      discharge,
      clearances,
      requiredClearances: requiredClearances(admission.insuranceType),
      missingClearances: missingClearances(admission.insuranceType, given),
      missingSummary: missingSummary(discharge),
      openWork: work,
      finalBill: finalBill ? { id: finalBill.id, billNo: finalBill.billNo, generatedAt: finalBill.generatedAt, netPayable: finalBill.netPayable, current: state.billCurrent } : null,
      money: { blockers: state.blockers, figures: rights.seeMoney ? { netPayable: acct.account.netPayable, received: acct.account.received, balance: acct.account.balance, depositHeld: acct.account.depositHeld } : null },
    };
  },

  // The doctor decides the patient is ready: a discharge is started with its type. The summary starts with what the record already holds (the diagnosis, the
  // complaints, the medicines still ordered), for the doctor to correct.
  async initiate(actor, input) {
    await requirePermission(actor, "IP.DISCHARGE.ADD");
    const data = initiateSchema.parse(input);
    const doctorId = await doctorRepository.findByUserId(actor.id);
    return withTransaction(async (conn) => {
      const admission = await ipAdmissionService.admissionForDischarge(actor, data.admissionId, conn);
      if (admission.status !== "ADMITTED") throw errors.validation("Only a patient who is admitted can be discharged.");
      if (await ipDischargeRepository.getLive(admission.id, conn)) throw errors.conflict("A discharge is already under way for this admission.");
      const meds = await ipDischargeRepository.activeMedicineLines(admission.id, conn);
      const id = await ipDischargeRepository.insert({ campusId: actor.activeCampusId, admissionId: admission.id, type: data.type, typeNote: data.typeNote, doctorId: doctorId ?? null, finalDiagnosis: admission.provisionalDiagnosis?.slice(0, 500) ?? null, presentingComplaints: admission.admissionReason ?? null, dischargeMedications: meds.length ? medicineText(meds) : null, initiatedBy: actor.id }, conn);
      await audit(actor, conn, { eventType: "IP_DISCHARGE_STARTED", entityId: id, summary: `Discharge of ${admission.ipNo} started`, newValues: { admissionId: admission.id, type: data.type } });
      return { id, admissionId: admission.id };
    });
  },

  // The summary the doctor writes. Only until it is approved; the audit row names that it changed, never the clinical text.
  async saveSummary(actor, admissionId, input) {
    await requirePermission(actor, "IP.DISCHARGE.ADD");
    const data = summarySchema.parse(input);
    return withTransaction(async (conn) => {
      const admission = await ipAdmissionService.admissionForDischarge(actor, admissionId, conn);
      const discharge = await openDischarge(admission.id, conn);
      if (discharge.status !== "INITIATED") throw errors.validation("The summary cannot be changed after the doctor's approval. Cancel the discharge and start it again to change it.");
      if (!(await ipDischargeRepository.saveSummary(discharge.id, data, actor.id, conn))) throw errors.conflict("This discharge was just changed by someone else.");
      await audit(actor, conn, { eventType: "IP_DISCHARGE_SUMMARY_SAVED", entityId: discharge.id, summary: `Discharge summary of ${admission.ipNo} saved`, newValues: { admissionId: admission.id } });
      return { id: discharge.id };
    });
  },

  // The doctor's clinical approval: separate from every clearance. The required sections of the summary must be written.
  async approve(actor, admissionId) {
    await requirePermission(actor, "IP.DISCHARGE.APPROVE.ADD");
    return withTransaction(async (conn) => {
      const admission = await ipAdmissionService.admissionForDischarge(actor, admissionId, conn);
      const discharge = await openDischarge(admission.id, conn);
      if (discharge.status !== "INITIATED") throw errors.validation("This discharge is already approved.");
      const missing = missingSummary(discharge);
      if (missing.length) throw errors.validation(`Write the discharge summary first: ${missing.join(", ")}.`);
      if (!(await ipDischargeRepository.approve(discharge.id, actor.id, conn))) throw errors.conflict("This discharge was just changed by someone else.");
      await audit(actor, conn, { eventType: "IP_DISCHARGE_APPROVED", entityId: discharge.id, summary: `Discharge of ${admission.ipNo} approved by the doctor`, newValues: { admissionId: admission.id, type: discharge.type } });
      return { id: discharge.id };
    });
  },

  // The discharge is not going ahead (the patient stays). Everything stays on the record.
  async cancel(actor, admissionId, input) {
    await requirePermission(actor, "IP.DISCHARGE.ADD");
    const data = cancelSchema.parse(input);
    return withTransaction(async (conn) => {
      const admission = await ipAdmissionService.admissionForDischarge(actor, admissionId, conn);
      const discharge = await openDischarge(admission.id, conn);
      if (!(await ipDischargeRepository.cancel(discharge.id, { userId: actor.id, reason: data.reason }, conn))) throw errors.conflict("This discharge was just changed by someone else.");
      await audit(actor, conn, { eventType: "IP_DISCHARGE_CANCELLED", entityId: discharge.id, summary: `Discharge of ${admission.ipNo} cancelled`, oldValues: { status: discharge.status }, newValues: { admissionId: admission.id, reason: data.reason } });
      return { id: discharge.id };
    });
  },

  // The final bill: the room rent is finished first, then the whole account is saved as the numbered final bill. It can be made again if charges change.
  async makeFinalBill(actor, admissionId) {
    await requirePermission(actor, "IP.DISCHARGE.BILLING.ADD");
    return withTransaction(async (conn) => {
      const admission = await ipAdmissionService.admissionForDischarge(actor, admissionId, conn);
      if (admission.status !== "ADMITTED") throw errors.validation("The final bill is made while the patient is still admitted.");
      await openDischarge(admission.id, conn);
      await roomRentService.finalizeInTransaction(actor, conn, admission.id);
      return ipBillService.finalBillInTransaction(actor, conn, admission.id);
    });
  },

  // One clearance. A billing clearance needs the final bill of the account as it stands and nothing open on the account, unless a person with the override
  // right gives the reason. Insurance only applies to a patient who is not paying cash.
  async clear(actor, admissionId, input) {
    const data = clearSchema.parse(input);
    await requirePermission(actor, CLEAR_RIGHT[data.kind]);
    return withTransaction(async (conn) => {
      const admission = await ipAdmissionService.admissionForDischarge(actor, admissionId, conn);
      const discharge = await openDischarge(admission.id, conn);
      if (data.kind === "INSURANCE" && admission.insuranceType === "CASH") throw errors.validation("This is a cash admission: there is no insurance clearance.");
      let overrideReason = null;
      if (data.kind === "BILLING") {
        const [finalBill, acct] = await Promise.all([ipBillService.latestFinalBill(admission.id, conn), ipBillService.accountInTransaction(actor, conn, admission.id)]);
        const state = billState(acct.account, finalBill);
        const problems = [...(state.billCurrent ? [] : ["the final bill is missing or out of date"]), ...state.blockers];
        if (problems.length) {
          if (!data.overrideReason) throw errors.validation(`Billing cannot be cleared: ${problems.join("; ")}.`);
          await requirePermission(actor, "IP.DISCHARGE.OVERRIDE.ADD");
          overrideReason = data.overrideReason;
        }
      }
      if (!(await ipDischargeRepository.insertClearance({ dischargeId: discharge.id, kind: data.kind, note: data.note, overrideReason, clearedBy: actor.id }, conn))) throw errors.conflict("This clearance has already been given.");
      await audit(actor, conn, { eventType: "IP_DISCHARGE_CLEARED", entityId: discharge.id, summary: `${CLEARANCE_LABELS[data.kind]} given for ${admission.ipNo}`, newValues: { admissionId: admission.id, kind: data.kind, override: Boolean(overrideReason) } });
      return { id: discharge.id };
    });
  },

  // The patient leaves. Needs the doctor's approval; the clearances (nursing, pharmacy, billing, insurance for insured patients) and the final bill of the
  // account as it stands; no test left uncollected. The room rent is finished, the bed is released and the admission is DISCHARGED, in one transaction.
  async complete(actor, admissionId, input) {
    await requirePermission(actor, "IP.DISCHARGE.COMPLETE.ADD");
    const data = completeSchema.parse(input ?? {});
    if (data.overrideReason) await requirePermission(actor, "IP.DISCHARGE.OVERRIDE.ADD");
    return withTransaction(async (conn) => {
      const admission = await ipAdmissionService.admissionForDischarge(actor, admissionId, conn);
      if (admission.status !== "ADMITTED") throw errors.validation("Only a patient who is admitted can be discharged.");
      const discharge = await openDischarge(admission.id, conn);
      if (discharge.status !== "APPROVED") throw errors.validation("The doctor has not approved the discharge yet.");

      const work = await ipDischargeRepository.openWork(admission.id, conn);
      if (work.investigations > 0) throw errors.validation(`${work.investigations} investigation${work.investigations === 1 ? " is" : "s are"} not yet done. Do or cancel ${work.investigations === 1 ? "it" : "them"} first.`);
      if (work.serviceOrders > 0) throw errors.validation(`${work.serviceOrders} service order${work.serviceOrders === 1 ? " is" : "s are"} still waiting. Enter or cancel ${work.serviceOrders === 1 ? "it" : "them"} first.`);

      const clearances = await ipDischargeRepository.listClearances(discharge.id, conn);
      const missing = missingClearances(admission.insuranceType, clearances.map((c) => c.kind));
      if (missing.length && !data.overrideReason) throw errors.validation(`Clearance still needed: ${missing.map((k) => CLEARANCE_LABELS[k]).join(", ")}.`);

      // Every charge is finished before the bill is checked.
      await roomRentService.finalizeInTransaction(actor, conn, admission.id);
      const [finalBill, acct] = await Promise.all([ipBillService.latestFinalBill(admission.id, conn), ipBillService.accountInTransaction(actor, conn, admission.id)]);
      const state = billState(acct.account, finalBill);
      const billingCleared = clearances.find((c) => c.kind === "BILLING");
      if (!state.billCurrent) {
        if (!data.overrideReason) throw errors.validation("The charges changed after the final bill was made. Make the final bill again.");
        await ipBillService.finalBillInTransaction(actor, conn, admission.id);
      }
      if (state.blockers.length && !billingCleared?.overrideReason && !data.overrideReason) throw errors.validation(`The account is not clear: ${state.blockers.join("; ")}.`);

      await ipBedService.releaseForDischarge(actor, conn, admission.id);
      await ipAdmissionService.markDischarged(actor, conn, admission.id, { type: discharge.type });
      if (!(await ipDischargeRepository.complete(discharge.id, { userId: actor.id, overrideReason: data.overrideReason }, conn))) throw errors.conflict("This discharge was just changed by someone else.");
      await audit(actor, conn, { eventType: "IP_DISCHARGE_COMPLETED", entityId: discharge.id, summary: `${admission.ipNo} discharged`, newValues: { admissionId: admission.id, type: discharge.type, override: Boolean(data.overrideReason), openAmount: fromPaise(acct.account.paise.balance) } });
      return { id: discharge.id, admissionId: admission.id };
    });
  },

  // The discharge summary for printing: the doctor's sections with the patient, the stay, the investigation results and the services from the record. Reading
  // it is audited.
  async printDocument(actor, admissionId) {
    await requirePermission(actor, "IP.DISCHARGE.PRINT");
    const admission = await ipAdmissionService.admissionForDischarge(actor, admissionId);
    const discharge = await ipDischargeRepository.getLive(admission.id);
    if (!discharge) throw new AppError("No discharge summary for this admission.", { code: "IP_DISCHARGE_NOT_FOUND", status: 404 });
    const [results, services] = await Promise.all([ipDischargeRepository.investigationResults(admission.id), ipDischargeRepository.servicesGiven(admission.id)]);
    const { ip } = await getRequestContext();
    await auditService.recordSafe({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, eventType: "IP_DISCHARGE_SUMMARY_PRINTED", entityType: "ip_discharges", entityId: discharge.id, summary: `Discharge summary of ${admission.ipNo} opened for print` });
    return { admission, discharge, results, services };
  },
};

