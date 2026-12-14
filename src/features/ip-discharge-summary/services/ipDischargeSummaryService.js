import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as doctorRepository from "@/features/doctor/repositories/doctorRepository";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import * as ipDischargeRepository from "@/features/ip-discharge/repositories/ipDischargeRepository";
import { missingSummary } from "@/features/ip-discharge/rules/discharge-rules";
import { summarySchema } from "@/features/ip-discharge/validations/discharge-validation";
import * as ipDischargeEntryRepository from "@/features/ip-discharge-entry/repositories/ipDischargeEntryRepository";
import * as ipDischargeSummaryRepository from "@/features/ip-discharge-summary/repositories/ipDischargeSummaryRepository";

// The discharge summary: written by the doctor at any time while the patient is admitted or after the discharge entry, approved only after the discharge entry.
// Approval is a clinical decision and finishes the "summary" step of the entry. A summary can no longer change once it is approved.

export const SUMMARY_PAGE_SIZE = 25;

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "ip_discharge_summaries", ...entry }, conn);
}

// The admission, locked, that may carry a summary: admitted, or discharged with a live discharge entry.
async function summarizable(actor, admissionId, conn) {
  const admission = await ipAdmissionService.admissionForDischarge(actor, admissionId, conn);
  const entry = await ipDischargeEntryRepository.getLive(admission.id, conn);
  if (admission.status !== "ADMITTED" && !entry) throw errors.validation("A discharge summary can be written for an admitted patient or one with a discharge entry.");
  return { admission, entry };
}

export const ipDischargeSummaryService = {
  async list(actor, { q, tab, page } = {}) {
    await requirePermission(actor, "IP.DISCHARGESUM.VIEW");
    const p = Math.max(1, Number(page) || 1);
    const text = String(q ?? "").trim().slice(0, 100) || null;
    const which = ["notstarted", "draft", "approved"].includes(tab) ? tab : "all";
    const { rows, total, counts } = await ipDischargeSummaryRepository.list(actor.activeCampusId, { q: text, tab: which }, { limit: SUMMARY_PAGE_SIZE, offset: (p - 1) * SUMMARY_PAGE_SIZE });
    return { rows, total, counts, page: p, pageSize: SUMMARY_PAGE_SIZE, tab: which, q: text };
  },

  // One admission's summary for the editor. With none written yet, the form starts from what the record holds (the diagnosis and the medicines still ordered).
  async forAdmission(actor, admissionId) {
    await requirePermission(actor, "IP.DISCHARGESUM.VIEW");
    const admission = await ipAdmissionService.admissionForDischarge(actor, admissionId);
    const [entry, summary] = await Promise.all([ipDischargeEntryRepository.getLive(admission.id), ipDischargeSummaryRepository.getByAdmission(admission.id)]);
    if (admission.status !== "ADMITTED" && !entry) throw new AppError("Admission not found.", { code: "ADMISSION_NOT_FOUND", status: 404 });
    let values = summary;
    if (!summary) {
      const meds = await ipDischargeRepository.activeMedicineLines(admission.id);
      values = { status: "DRAFT", finalDiagnosis: admission.provisionalDiagnosis ?? null, presentingComplaints: admission.admissionReason ?? null, dischargeMedications: meds.map((m) => [m.itemName, m.dose, m.route, m.frequency, `${m.durationDays} days`].filter(Boolean).join(" · ")).join("\n") || null };
    }
    const { ip } = await getRequestContext();
    await auditService.recordSafe({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "ip_discharge_summaries", entityId: summary?.id ?? admission.id, eventType: "IP_DISCHARGE_SUMMARY_VIEWED", summary: `Discharge summary of ${admission.ipNo} opened` });
    const approved = summary?.status === "APPROVED";
    return {
      admission: { id: admission.id, ipNo: admission.ipNo, status: admission.status, patientName: admission.patient.fullName, uhid: admission.patient.uhid, admittedAt: admission.admittedAt },
      entry,
      summary: { ...values, saved: Boolean(summary) },
      missing: missingSummary(values),
      rights: { write: hasPermission(actor, "IP.DISCHARGE.ADD") && !approved, approve: hasPermission(actor, "IP.DISCHARGE.APPROVE.ADD") && Boolean(entry) && Boolean(summary) && !approved, print: hasPermission(actor, "IP.DISCHARGE.PRINT") },
    };
  },

  // Saves the draft. Allowed before the discharge too; refused once approved. The audit row says the summary changed, never the clinical text.
  async save(actor, admissionId, input) {
    await requirePermission(actor, "IP.DISCHARGE.ADD");
    const data = summarySchema.parse(input);
    const doctorId = await doctorRepository.findByUserId(actor.id);
    return withTransaction(async (conn) => {
      const { admission } = await summarizable(actor, admissionId, conn);
      const existing = await ipDischargeSummaryRepository.getByAdmission(admission.id, conn, { forUpdate: true });
      if (existing?.status === "APPROVED") throw errors.validation("The summary cannot be changed after it is approved.");
      await ipDischargeSummaryRepository.saveDraft({ campusId: actor.activeCampusId, admissionId: admission.id, doctorId: doctorId ?? null, summary: data, userId: actor.id }, conn);
      await audit(actor, conn, { eventType: "IP_DISCHARGE_SUMMARY_SAVED", entityId: admission.id, summary: `Discharge summary of ${admission.ipNo} saved`, newValues: { admissionId: admission.id } });
      return { admissionId: admission.id };
    });
  },

  // The doctor's approval: only after the discharge entry, with the required sections written. Finishes the summary step of the entry.
  async approve(actor, admissionId) {
    await requirePermission(actor, "IP.DISCHARGE.APPROVE.ADD");
    return withTransaction(async (conn) => {
      const { admission, entry } = await summarizable(actor, admissionId, conn);
      if (!entry) throw errors.validation("The summary can be approved only after the discharge entry is made.");
      const summary = await ipDischargeSummaryRepository.getByAdmission(admission.id, conn, { forUpdate: true });
      if (!summary) throw errors.validation("Write the discharge summary first.");
      if (summary.status === "APPROVED") throw errors.validation("This summary is already approved.");
      const missing = missingSummary(summary);
      if (missing.length) throw errors.validation(`Write the discharge summary first: ${missing.join(", ")}.`);
      if (!(await ipDischargeSummaryRepository.approve(admission.id, actor.id, conn))) throw errors.conflict("This summary was just changed by someone else.");
      await ipDischargeEntryRepository.setSummaryApproved(admission.id, conn);
      await audit(actor, conn, { eventType: "IP_DISCHARGE_SUMMARY_APPROVED", entityId: summary.id, summary: `Discharge summary of ${admission.ipNo} approved`, newValues: { admissionId: admission.id } });
      return { admissionId: admission.id };
    });
  },

  // The summary for printing: the doctor's sections with the patient, the stay, the investigation results and the services. Reading it is audited.
  async printDocument(actor, admissionId) {
    await requirePermission(actor, "IP.DISCHARGE.PRINT");
    const admission = await ipAdmissionService.admissionForDischarge(actor, admissionId);
    const [summary, entry] = await Promise.all([ipDischargeSummaryRepository.getByAdmission(admission.id), ipDischargeEntryRepository.getLive(admission.id)]);
    if (!summary) throw new AppError("No discharge summary for this admission.", { code: "IP_DISCHARGE_NOT_FOUND", status: 404 });
    const [results, services] = await Promise.all([ipDischargeRepository.investigationResults(admission.id), ipDischargeRepository.servicesGiven(admission.id)]);
    const { ip } = await getRequestContext();
    await auditService.recordSafe({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "ip_discharge_summaries", entityId: summary.id, eventType: "IP_DISCHARGE_SUMMARY_PRINTED", summary: `Discharge summary of ${admission.ipNo} printed` });
    const discharge = { ...summary, type: entry?.type ?? null, typeNote: entry?.typeNote ?? null, completedAt: entry?.dischargedAt ?? null, initiatedAt: summary.updatedAt };
    return { admission, discharge, results, services };
  },
};
