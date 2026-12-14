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
import * as creditCustomerRepository from "@/features/ip-credit-customer/repositories/creditCustomerRepository";
import { ipBillService } from "@/features/ip-bill/services/ipBillService";
import * as ipDischargeEntryRepository from "@/features/ip-discharge-entry/repositories/ipDischargeEntryRepository";
import * as ipDischargeBillRepository from "@/features/ip-discharge-bill/repositories/ipDischargeBillRepository";
import { ALREADY_SAVED_MESSAGE, CHARGES_CHANGED_MESSAGE } from "@/features/ip-discharge-bill/constants/discharge-bill-constants";
import { settleSchema } from "@/features/ip-discharge-bill/validations/discharge-bill-validation";
import * as ipPartBillRepository from "@/features/ip-part-bill/repositories/ipPartBillRepository";
import { buildPartBill } from "@/features/ip-part-bill/rules/part-bill-rules";

// Discharge billing: once the discharge entry exists (the patient is already discharged and the room checked out), the stay is shown by procedure category and
// settled in one save (discount, held deposit, payment, final bill). Billing then marks its step done; a cash patient with an amount still owed has the receipt
// step left, a credit patient (insurance / corporate) has none and what is owed goes to the Pending credit collection screen. This service checks the rights
// and the entry; the ledger and the bills are written only by the IP billing service, in this transaction.

const alreadySaved = () => new AppError(ALREADY_SAVED_MESSAGE, { code: "IP_BILL_ALREADY_SAVED", status: 409 });
const chargesChanged = () => new AppError(CHARGES_CHANGED_MESSAGE, { code: "IP_CHARGES_CHANGED", status: 409 });

// The admission, locked, with its live discharge entry, while the discharge bill is still to be made.
async function lockForSettling(actor, admissionId, conn, requestId = null) {
  const admission = await ipAdmissionService.admissionForDischarge(actor, admissionId, conn);
  const entry = await ipDischargeEntryRepository.getLive(admission.id, conn, { forUpdate: true });
  if (!entry) throw errors.validation("Make the discharge entry first.");
  if (entry.billingStatus !== "PENDING") {
    // The same save sent twice (a double click) is told so, not that the bill is made: the first one made it.
    if (requestId && (await ipDischargeBillRepository.findBillByRequest(actor.activeCampusId, requestId, conn))) throw alreadySaved();
    throw errors.validation("The discharge bill is already made for this patient.");
  }
  return { admission, entry };
}

async function settle(actor, conn, admissionId, data) {
  const { admission, entry } = await lockForSettling(actor, admissionId, conn, data.requestId);
  if (data.payType === "CREDIT") {
    const customer = await creditCustomerRepository.getCreditCustomer(data.creditCustomerId, conn);
    if (!customer || customer.campusId !== Number(actor.activeCampusId) || !customer.isActive) throw errors.validation("Choose an active credit customer.");
  }
  if (await ipDischargeBillRepository.findBillByRequest(actor.activeCampusId, data.requestId, conn)) throw alreadySaved();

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
  const credit = data.payType === "CREDIT";
  if (!(await ipDischargeEntryRepository.setBilled(entry.id, { userId: actor.id, credit, balance: bill.account.balance, creditCustomerId: data.creditCustomerId }, conn))) throw errors.conflict("This discharge was just changed by someone else.");
  return { billId: bill.id, billNo: bill.billNo, receiptEntryId: receipt?.id ?? null, balance: bill.account.balance };
}

export const BILL_LIST_PAGE_SIZE = 25;

export const ipDischargeBillService = {
  // What the printed final bill shows besides the bill itself: the discharge date, how the bill was settled (cash or credit) and the credit customer.
  async printInfo(actor, admissionId) {
    await requirePermission(actor, "IP.BILL.PRINT");
    const entry = await ipDischargeEntryRepository.getLive(Number(admissionId));
    return entry ? { dischargedAt: entry.dischargedAt, payType: entry.payType, creditCustomerName: entry.creditCustomerName, dischargeType: entry.type } : null;
  },

  // The discharged patients with their discharge billing: pending, done or all (the screen's first view, before a patient number is typed).
  async list(actor, { tab, q, page } = {}) {
    await requirePermission(actor, "IP.DISCHARGEBILL.VIEW");
    const which = ["pending", "done"].includes(tab) ? tab : "all";
    const p = Math.max(1, Number(page) || 1);
    const text = String(q ?? "").trim().slice(0, 100) || null;
    const step = which === "pending" ? "billing_pending" : which === "done" ? "billing_done" : "all";
    const { rows, total } = await ipDischargeEntryRepository.listEntries(actor.activeCampusId, { step, q: text }, { limit: BILL_LIST_PAGE_SIZE, offset: (p - 1) * BILL_LIST_PAGE_SIZE });
    return { rows, total, page: p, pageSize: BILL_LIST_PAGE_SIZE, tab: which, q: text };
  },

  // The screen for an IP number or a UHID. state: NO_ENTRY (no figures), OPEN (can be settled) or CLOSED (discharged, read only). Reading figures is audited.
  async byNumber(actor, rawNumber) {
    await requirePermission(actor, "IP.DISCHARGEBILL.VIEW");
    const number = String(rawNumber ?? "").trim().toUpperCase();
    if (!number) return { found: false };
    const patient = await ipDischargeBillRepository.findByNumber(actor.activeCampusId, number);
    if (!patient) return { found: false, number };
    const entry = await ipDischargeEntryRepository.getLive(patient.admissionId);
    // NO_ENTRY: still admitted, no entry. OPEN: the bill is to be made. BILLED: made, the receipt is still to collect. CLOSED: nothing left (or an older discharge).
    const state = !entry ? (patient.status === "DISCHARGED" ? "CLOSED" : "NO_ENTRY") : entry.billingStatus === "PENDING" ? "OPEN" : entry.receiptStatus === "PENDING" ? "BILLED" : "CLOSED";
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
    const collect = state === "BILLED" && hasPermission(actor, "IP.DISCHARGE.BILLING.ADD") && hasPermission(actor, "IP.BILL.ADD");
    const { paise: _paise, ...figures } = account;
    const creditCustomers = open ? (await creditCustomerRepository.listCreditCustomers(actor.activeCampusId, { activeOnly: true })).map((c) => ({ id: c.id, name: c.name, type: c.customerType })) : [];
    return {
      found: true,
      state,
      patient,
      entry: entry ? { type: entry.type, enteredAt: entry.enteredAt, dischargedAt: entry.dischargedAt, summaryStatus: entry.summaryStatus, billingStatus: entry.billingStatus, receiptStatus: entry.receiptStatus, creditStatus: entry.creditStatus, creditAmount: entry.creditAmount, payType: entry.payType, creditCustomerName: entry.creditCustomerName } : null,
      categories,
      totals,
      account: figures,
      creditCustomers,
      bills: bills.filter((b) => b.billType === "FINAL"),
      rights: { save: open, collect, money: open && hasPermission(actor, "IP.BILL.ADD"), discount: open && hasPermission(actor, "IP.BILL.DISCOUNT.ADD"), print: hasPermission(actor, "IP.BILL.PRINT") },
    };
  },

  // One save, all or nothing. If the charges are no longer what the cashier saw, nothing is settled.
  async save(actor, admissionId, input) {
    await requirePermission(actor, "IP.DISCHARGE.BILLING.ADD");
    const data = settleSchema.parse(input);
    if (data.payment || data.useDeposit) await requirePermission(actor, "IP.BILL.ADD");
    if (data.discount) await requirePermission(actor, "IP.BILL.DISCOUNT.ADD");
    try {
      return await withTransaction((conn) => settle(actor, conn, admissionId, data));
    } catch (error) {
      if (isDuplicateEntryError(error)) throw alreadySaved();
      throw error;
    }
  },
};
