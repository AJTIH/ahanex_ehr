import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { numberingService } from "@/features/numbering-series/services/numberingService";
import { ipBillService } from "@/features/ip-bill/services/ipBillService";
import * as ipAdvanceRepository from "@/features/ip-advance/repositories/ipAdvanceRepository";
import { advanceSchema, cancelAdvanceSchema } from "@/features/ip-advance/validations/ip-advance-validation";

// The one owner of IP advances (the numbered header). The money of an advance is written to the IP ledger by the IP billing service, in the same transaction,
// with the admission locked, so the account, refunds and the final bill see it like any other advance. Nothing is deleted: a cancelled advance stays on record.
// Order inside every write: permission -> validate -> business rules -> one transaction (header + ledger entries + audit).

const refuse = (message, code) => new AppError(message, { code, status: 409 });
const notFound = () => new AppError("Advance not found.", { code: "ADVANCE_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "ip_advances", ...entry }, conn);
}

export const ipAdvanceService = {
  // The screen for one patient number (an IP number or a UHID of a patient who is admitted now): the patient panel, the advances taken, the account and whether
  // an advance can be taken. Reading it is audited (it shows who is in the clinic and what they owe).
  async byNumber(actor, rawNumber) {
    await requirePermission(actor, "IP.ADVANCE.VIEW");
    const number = String(rawNumber ?? "").trim().toUpperCase();
    if (!number) return { found: false };
    const patient = await ipAdvanceRepository.findStandingByNumber(actor.activeCampusId, number);
    if (!patient) return { found: false, number };
    const [advances, account, discharging] = await Promise.all([
      ipAdvanceRepository.listForAdmission(patient.admissionId),
      ipBillService.accountSummary(patient.admissionId),
      ipAdvanceRepository.hasLiveDischarge(patient.admissionId),
    ]);
    await auditService.recordSafe({ actorUserId: actor.id, campusId: actor.activeCampusId, entityType: "ip_admissions", entityId: patient.admissionId, eventType: "IP_ADVANCE_VIEWED", summary: `Advances of ${patient.ipNo} opened`, ipAddress: (await getRequestContext()).ip });
    return {
      found: true,
      patient,
      advances,
      account,
      canTake: !discharging && hasPermission(actor, "IP.ADVANCE.ADD"),
      blockedBy: discharging ? "A discharge entry exists for this admission, so no advance can be taken." : null,
      rights: { add: hasPermission(actor, "IP.ADVANCE.ADD"), print: hasPermission(actor, "IP.ADVANCE.PRINT"), cancel: hasPermission(actor, "IP.ADVANCE.CANCEL.ADD") },
    };
  },

  // Takes one advance on an admission: the header, one ledger entry for each mode that has an amount, and the audit, in one transaction. A second save with the
  // same request id (a double click) is refused.
  async take(actor, admissionId, input) {
    await requirePermission(actor, "IP.ADVANCE.ADD");
    const data = advanceSchema.parse(input);
    try {
      return await ipBillService.withLockedAccount(actor, admissionId, async ({ conn, admission }) => {
        if (admission.status !== "ADMITTED") throw errors.validation("An advance can only be taken on an admission that stands.");
        if (await ipAdvanceRepository.hasLiveDischarge(admission.id, conn)) throw refuse("A discharge entry exists for this admission, so no advance can be taken.", "IP_ADVANCE_DISCHARGING");
        const { formatted } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: "IP_ADVANCE" });
        const id = await ipAdvanceRepository.insertAdvance({ campusId: actor.activeCampusId, admissionId: admission.id, advanceNo: formatted, advanceDate: todayInClinic(), description: data.description, total: data.total, requestId: data.requestId, createdBy: actor.id }, conn);
        await ipBillService.addAdvanceEntries(actor, conn, admission, { advanceId: id, advanceNo: formatted, lines: data.lines });
        await audit(actor, conn, { eventType: "IP_ADVANCE_TAKEN", entityId: id, summary: `Advance ${formatted} of ${data.total} taken on ${admission.ipNo}`, newValues: { advanceNo: formatted, total: data.total, modes: data.lines.map((l) => l.mode) } });
        return { id, advanceNo: formatted, total: data.total };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw refuse("This advance was already saved.", "IP_ADVANCE_DUPLICATE");
      throw error;
    }
  },

  // Cancels an advance with a reason: the header and every entry together. Refused when money from it was already given back or adjusted.
  async cancel(actor, advanceId, input) {
    await requirePermission(actor, "IP.ADVANCE.CANCEL.ADD");
    const data = cancelAdvanceSchema.parse(input);
    const id = Number(advanceId);
    const found = Number.isInteger(id) && id > 0 ? await ipAdvanceRepository.getAdvance(id) : null;
    if (!found || found.campusId !== Number(actor.activeCampusId)) throw notFound();
    return ipBillService.withLockedAccount(actor, found.admissionId, async ({ conn, admission, categories, entries }) => {
      if (admission.status !== "ADMITTED") throw errors.validation("An advance can only be cancelled while the admission stands.");
      const advance = await ipAdvanceRepository.lockAdvance(id, conn);
      if (!advance || advance.status !== "ACTIVE") throw refuse("This advance is already cancelled.", "IP_ADVANCE_CANCELLED");
      await ipBillService.cancelAdvanceEntries(actor, conn, admission, { advanceId: id, reason: data.reason, categories, entries });
      if (!(await ipAdvanceRepository.cancelAdvance(id, { userId: actor.id, reason: data.reason }, conn))) throw refuse("This advance is already cancelled.", "IP_ADVANCE_CANCELLED");
      await audit(actor, conn, { eventType: "IP_ADVANCE_CANCELLED", entityId: id, summary: `Advance ${advance.advanceNo} cancelled on ${admission.ipNo}`, oldValues: { status: "ACTIVE" }, newValues: { status: "CANCELLED", reason: data.reason } });
      return { id };
    });
  },

  // One advance for the receipt: the header, its lines and the patient.
  async receipt(actor, advanceId) {
    await requirePermission(actor, "IP.ADVANCE.PRINT");
    const id = Number(advanceId);
    const advance = Number.isInteger(id) && id > 0 ? await ipAdvanceRepository.getAdvanceWithLines(id) : null;
    if (!advance || advance.campusId !== Number(actor.activeCampusId)) throw notFound();
    const patient = await ipAdvanceRepository.getPatientOfAdmission(advance.admissionId);
    return { advance, patient };
  },
};
