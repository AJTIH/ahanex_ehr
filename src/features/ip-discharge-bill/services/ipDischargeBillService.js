import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import * as ipBillRepository from "@/features/ip-bill/repositories/ipBillRepository";
import { toPaise } from "@/features/ip-bill/rules/bill-account-rules";
import { ipBillService } from "@/features/ip-bill/services/ipBillService";
import * as ipDischargeRepository from "@/features/ip-discharge/repositories/ipDischargeRepository";
import * as ipDischargeBillRepository from "@/features/ip-discharge-bill/repositories/ipDischargeBillRepository";
import { ALREADY_SAVED_MESSAGE, CHARGES_CHANGED_MESSAGE } from "@/features/ip-discharge-bill/constants/discharge-bill-constants";
import { settleSchema } from "@/features/ip-discharge-bill/validations/discharge-bill-validation";
import * as ipPartBillRepository from "@/features/ip-part-bill/repositories/ipPartBillRepository";
import { buildPartBill } from "@/features/ip-part-bill/rules/part-bill-rules";
import { roomRentService } from "@/features/ip-room-rent/services/roomRentService";

// Discharge billing: once the discharge entry exists, the stay is shown by procedure category and settled in one save (discount, held deposit, payment, final
// bill). This service checks the rights and the discharge entry; the ledger and the bills are written only by the IP billing service, in this transaction.

const alreadySaved = () => new AppError(ALREADY_SAVED_MESSAGE, { code: "IP_BILL_ALREADY_SAVED", status: 409 });
const chargesChanged = () => new AppError(CHARGES_CHANGED_MESSAGE, { code: "IP_CHARGES_CHANGED", status: 409 });

// The admission, locked, while it can still be settled: admitted, with a discharge entry that is neither cancelled nor completed.
async function lockForSettling(actor, admissionId, conn) {
  const admission = await ipAdmissionService.admissionForDischarge(actor, admissionId, conn);
  if (admission.status !== "ADMITTED") throw errors.validation("This patient has already been discharged.");
  const discharge = await ipDischargeRepository.getLive(admission.id, conn, { forUpdate: true });
  if (!discharge) throw errors.validation("Make the discharge entry first.");
  if (discharge.status === "COMPLETED") throw errors.validation("This patient has already been discharged.");
  return admission;
}

async function settle(actor, conn, admissionId, data) {
  const admission = await lockForSettling(actor, admissionId, conn);
  if (await ipDischargeBillRepository.findBillByRequest(actor.activeCampusId, data.requestId, conn)) throw alreadySaved();
  await roomRentService.finalizeInTransaction(actor, conn, admission.id);

  const fresh = async () => ({ conn, ...(await ipBillService.accountInTransaction(actor, conn, admission.id)) });
  let state = await fresh();
  if (toPaise(state.account.charges) !== toPaise(data.expectedNet)) throw chargesChanged();

  if (data.discount) {
    await ipBillService.discountIn(actor, state, data.discount);
    state = await fresh();
  }
  if (data.useDeposit) {
    await ipBillService.adjustDepositIn(actor, state, { amount: data.useDeposit, reason: "Used against the discharge bill" });
    state = await fresh();
  }
  const receipt = data.payment ? await ipBillService.receivePaymentIn(actor, state, data.payment) : null;
  const bill = await ipBillService.finalBillInTransaction(actor, conn, admission.id, { requestId: data.requestId });
  return { billId: bill.id, billNo: bill.billNo, receiptEntryId: receipt?.id ?? null, balance: bill.account.balance };
}

export const ipDischargeBillService = {
  // The screen for an IP number or a UHID. state: NO_ENTRY (no figures), OPEN (can be settled) or CLOSED (discharged, read only). Reading figures is audited.
  async byNumber(actor, rawNumber) {
    await requirePermission(actor, "IP.DISCHARGEBILL.VIEW");
    const number = String(rawNumber ?? "").trim().toUpperCase();
    if (!number) return { found: false };
    const patient = await ipDischargeBillRepository.findByNumber(actor.activeCampusId, number);
    if (!patient) return { found: false, number };
    const discharge = await ipDischargeRepository.getLive(patient.admissionId);
    const state = patient.status === "DISCHARGED" || discharge?.status === "COMPLETED" ? "CLOSED" : discharge ? "OPEN" : "NO_ENTRY";
    if (state === "NO_ENTRY") return { found: true, state, patient };

    const [sources, { account }, bills] = await Promise.all([
      ipPartBillRepository.listSources(patient.admissionId, todayInClinic()),
      ipBillService.accountInTransaction(actor, undefined, patient.admissionId),
      ipBillRepository.listBills(patient.admissionId),
    ]);
    const { categories, totals } = buildPartBill({ sources, entries: [] });
    const { ip } = await getRequestContext();
    await auditService.recordSafe({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "ip_admissions", entityId: patient.admissionId, eventType: "IP_DISCHARGE_BILL_VIEWED", summary: `Discharge bill of ${patient.ipNo} opened`, newValues: { net: account.netPayable, balance: account.balance } });
    const open = state === "OPEN" && hasPermission(actor, "IP.DISCHARGE.BILLING.ADD");
    const { paise: _paise, ...figures } = account;
    return {
      found: true,
      state,
      patient,
      discharge: discharge ? { type: discharge.type, status: discharge.status, initiatedAt: discharge.initiatedAt, completedAt: discharge.completedAt } : null,
      categories,
      totals,
      account: figures,
      bills: bills.filter((b) => b.billType === "FINAL"),
      rights: { save: open, money: open && hasPermission(actor, "IP.BILL.ADD"), discount: open && hasPermission(actor, "IP.BILL.DISCOUNT.ADD"), print: hasPermission(actor, "IP.BILL.PRINT") },
    };
  },

  // One save, all or nothing. If the charges are no longer what the cashier saw, nothing is settled; the room rent that is due is then recorded on its own,
  // so the figures show it when the screen is read again (without this a new rent day would refuse every save).
  async save(actor, admissionId, input) {
    await requirePermission(actor, "IP.DISCHARGE.BILLING.ADD");
    const data = settleSchema.parse(input);
    if (data.payment || data.useDeposit) await requirePermission(actor, "IP.BILL.ADD");
    if (data.discount) await requirePermission(actor, "IP.BILL.DISCOUNT.ADD");
    try {
      return await withTransaction((conn) => settle(actor, conn, admissionId, data));
    } catch (error) {
      if (isDuplicateEntryError(error)) throw alreadySaved();
      if (error?.code === "IP_CHARGES_CHANGED") {
        await withTransaction(async (conn) => {
          const admission = await lockForSettling(actor, admissionId, conn);
          await roomRentService.finalizeInTransaction(actor, conn, admission.id);
        });
      }
      throw error;
    }
  },
};
