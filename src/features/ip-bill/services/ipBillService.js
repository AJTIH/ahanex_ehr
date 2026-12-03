import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { numberingService } from "@/features/numbering-series/services/numberingService";
import * as ipBillRepository from "@/features/ip-bill/repositories/ipBillRepository";
import { cancelBreaksLedger, computeAccount, fromPaise, toPaise } from "@/features/ip-bill/rules/bill-account-rules";
import { adjustDepositSchema, authSchema, authUpdateSchema, cancelEntrySchema, discountSchema, receiptSchema, refundSchema } from "@/features/ip-bill/validations/ip-bill-validation";

// The one owner of the IP account: the ledger (advance, deposit, payment, refund, deposit adjustment, discount), the interim bills and the insurance
// authorizations. The charges are only READ from the room rent, service and medicine parts (their owners are the only writers). Every change of the account
// locks the admission row first, so two cashiers cannot over-refund or over-collect. Nothing is deleted: a ledger entry is cancelled with a reason.
// The final bill is made with the discharge.

const notFound = () => new AppError("Admission not found.", { code: "ADMISSION_NOT_FOUND", status: 404 });
const refuse = (message, code = "IP_BILL_REFUSED") => new AppError(message, { code, status: 409 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "ip_account_entries", ...entry }, conn);
}

async function loadAdmission(actor, id, conn) {
  const admission = await ipBillRepository.getAdmissionForBill(id, conn);
  if (!admission || admission.campusId !== Number(actor.activeCampusId)) throw notFound();
  return admission;
}

// The account of an admission as it stands (inside a transaction when the admission is locked).
async function accountOf(admissionId, conn) {
  const [categories, entries] = await Promise.all([ipBillRepository.listCategories(admissionId, conn), ipBillRepository.listEntries(admissionId, conn)]);
  return { categories, entries, account: computeAccount(categories, entries) };
}

// Opens a transaction on the locked admission and gives the callback the fresh account.
async function changeAccount(actor, admissionId, fn) {
  return withTransaction(async (conn) => {
    const admission = await loadAdmission(actor, admissionId, conn);
    await ipBillRepository.lockAdmission(admission.id, conn);
    const state = await accountOf(admission.id, conn);
    return fn({ conn, admission, ...state });
  });
}


// Saves a numbered statement of the account with a line for each category. INTERIM uses the interim series, FINAL the final bill series.
async function saveBill(actor, conn, admission, categories, account, billType) {
  if (categories.length === 0) throw refuse("There is nothing charged yet to bill.", "IP_NOTHING_TO_BILL");
  const final = billType === "FINAL";
  const { formatted } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: final ? "IP_FINAL_BILL" : "IP_BILL" });
  const billId = await ipBillRepository.insertBill(
    { campusId: actor.activeCampusId, admissionId: admission.id, billNo: formatted, billType, gross: account.gross, lineDiscount: account.lineDiscount, accountDiscount: account.accountDiscount, netPayable: account.netPayable, received: account.received, depositHeld: account.depositHeld, balance: account.balance, generatedBy: actor.id },
    conn,
  );
  let lineNo = 1;
  for (const c of categories) await ipBillRepository.insertBillLine({ billId, lineNo: lineNo++, category: c.category.slice(0, 40), description: c.source === "ROOM_RENT" ? "Room rent" : c.source === "PHARMACY" ? "Medicines issued less returned" : c.category, amount: c.net }, conn);
  await audit(actor, conn, { eventType: final ? "IP_FINAL_BILL_MADE" : "IP_INTERIM_BILL_MADE", entityId: billId, entityType: "ip_interim_bills", summary: `${final ? "Final" : "Interim"} bill ${formatted} for ${admission.ipNo}`, newValues: { netPayable: account.netPayable, balance: account.balance } });
  return { id: billId, billNo: formatted };
}

const inLabel = { ADVANCE: "Advance", DEPOSIT: "Deposit", PAYMENT: "Payment" };

export const ipBillService = {
  // The admissions that stand with what each owes or holds.
  async overview(actor) {
    await requirePermission(actor, "IP.BILL.VIEW");
    const rows = await ipBillRepository.listStandingAccounts(actor.activeCampusId);
    const accounts = rows.map((r) => {
      const netPayable = toPaise(r.charges) - toPaise(r.discount);
      const received = toPaise(r.moneyIn) - toPaise(r.refunded);
      return { ...r, netPayable: fromPaise(netPayable), received: fromPaise(received), balance: fromPaise(netPayable - received) };
    });
    const owed = accounts.reduce((t, a) => t + Math.max(toPaise(a.balance), 0), 0);
    const held = accounts.reduce((t, a) => t + toPaise(a.depositHeld), 0);
    return { accounts, totals: { owed: fromPaise(owed), depositsHeld: fromPaise(held), count: accounts.length } };
  },

  // One admission's account: breakdown by category, ledger, interim bills, insurance authorizations, and what the user may do. The read is audited.
  async forAdmission(actor, admissionId) {
    await requirePermission(actor, "IP.BILL.VIEW");
    const admission = await loadAdmission(actor, admissionId);
    const [{ categories, entries, account }, bills, auths] = await Promise.all([accountOf(admission.id), ipBillRepository.listBills(admission.id), ipBillRepository.listAuths(admission.id)]);
    await withTransaction((conn) => audit(actor, conn, { eventType: "IP_ACCOUNT_VIEWED", entityId: admission.id, entityType: "ip_admissions", summary: `Account of ${admission.ipNo} viewed` }));
    const add = hasPermission(actor, "IP.BILL.ADD");
    return {
      admission,
      categories,
      entries,
      account,
      bills,
      auths,
      rights: { add, discount: hasPermission(actor, "IP.BILL.DISCOUNT.ADD"), refund: hasPermission(actor, "IP.BILL.REFUND.ADD"), cancel: hasPermission(actor, "IP.BILL.CANCEL.ADD"), print: hasPermission(actor, "IP.BILL.PRINT") },
    };
  },

  // Money received. A payment cannot be more than what is outstanding; an advance or a deposit has no upper limit.
  async receive(actor, admissionId, input) {
    await requirePermission(actor, "IP.BILL.ADD");
    const data = receiptSchema.parse(input);
    return changeAccount(actor, admissionId, async ({ conn, admission, account }) => {
      if (data.type === "PAYMENT" && toPaise(data.amount) > account.paise.balance) throw refuse(`A payment cannot be more than the outstanding amount (${account.maxPayment}). Take the rest as an advance.`, "IP_PAYMENT_TOO_MUCH");
      const { formatted } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: "PAYMENT" });
      const id = await ipBillRepository.insertEntry({ campusId: actor.activeCampusId, admissionId: admission.id, entryType: data.type, amount: data.amount, mode: data.mode, reference: data.reference, documentNo: formatted, reason: null, createdBy: actor.id }, conn);
      await audit(actor, conn, { eventType: "IP_MONEY_RECEIVED", entityId: id, summary: `${inLabel[data.type]} ${data.amount} received on ${admission.ipNo} (${formatted})`, newValues: { type: data.type, amount: data.amount, mode: data.mode } });
      return { id, documentNo: formatted };
    });
  },

  // Money given back: an excess (up to the credit the patient has) or a deposit (up to what is held).
  async refund(actor, admissionId, input) {
    await requirePermission(actor, "IP.BILL.REFUND.ADD");
    const data = refundSchema.parse(input);
    return changeAccount(actor, admissionId, async ({ conn, admission, account }) => {
      const limit = data.source === "DEPOSIT" ? account.paise.depositHeld : Math.max(-account.paise.balance, 0);
      if (toPaise(data.amount) > limit) throw refuse(`At most ${fromPaise(limit)} can be given back${data.source === "DEPOSIT" ? " from the deposit" : " (the credit with the patient)"}.`, "IP_REFUND_TOO_MUCH");
      const { formatted } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: "REFUND" });
      const entryType = data.source === "DEPOSIT" ? "REFUND_DEPOSIT" : "REFUND_ADVANCE";
      const id = await ipBillRepository.insertEntry({ campusId: actor.activeCampusId, admissionId: admission.id, entryType, amount: data.amount, mode: data.mode, reference: data.reference, documentNo: formatted, reason: data.reason, createdBy: actor.id }, conn);
      await audit(actor, conn, { eventType: "IP_MONEY_REFUNDED", entityId: id, summary: `${data.amount} refunded on ${admission.ipNo} (${formatted})`, newValues: { source: data.source, amount: data.amount, reason: data.reason } });
      return { id, documentNo: formatted };
    });
  },

  // A held deposit moved into the bill: up to the deposit held and up to what is outstanding.
  async adjustDeposit(actor, admissionId, input) {
    await requirePermission(actor, "IP.BILL.ADD");
    const data = adjustDepositSchema.parse(input);
    return changeAccount(actor, admissionId, async ({ conn, admission, account }) => {
      const paise = toPaise(data.amount);
      if (paise > account.paise.depositHeld) throw refuse(`Only ${fromPaise(account.paise.depositHeld)} is held as a deposit.`, "IP_DEPOSIT_SHORT");
      if (paise > account.paise.balance) throw refuse(`Only ${account.maxPayment} is outstanding.`, "IP_ADJUST_TOO_MUCH");
      const id = await ipBillRepository.insertEntry({ campusId: actor.activeCampusId, admissionId: admission.id, entryType: "DEPOSIT_ADJUST", amount: data.amount, mode: null, reference: null, documentNo: null, reason: data.reason, createdBy: actor.id }, conn);
      await audit(actor, conn, { eventType: "IP_DEPOSIT_ADJUSTED", entityId: id, summary: `Deposit ${data.amount} adjusted on ${admission.ipNo}`, newValues: { amount: data.amount } });
      return { id };
    });
  },

  // A discount on the whole account, with its reason: never more than what is still owed.
  async discount(actor, admissionId, input) {
    await requirePermission(actor, "IP.BILL.DISCOUNT.ADD");
    const data = discountSchema.parse(input);
    return changeAccount(actor, admissionId, async ({ conn, admission, account }) => {
      if (toPaise(data.amount) > toPaise(account.discountable)) throw refuse(`A discount cannot be more than what is still owed (${account.discountable}).`, "IP_DISCOUNT_TOO_MUCH");
      const id = await ipBillRepository.insertEntry({ campusId: actor.activeCampusId, admissionId: admission.id, entryType: "DISCOUNT", amount: data.amount, mode: null, reference: null, documentNo: null, reason: data.reason, createdBy: actor.id }, conn);
      await audit(actor, conn, { eventType: "IP_DISCOUNT_GIVEN", entityId: id, summary: `Discount ${data.amount} on ${admission.ipNo}`, newValues: { amount: data.amount, reason: data.reason } });
      return { id };
    });
  },

  // An entry cancelled with a reason (the row stays). Refused when the ledger would no longer add up without it.
  async cancelEntry(actor, admissionId, entryId, input) {
    await requirePermission(actor, "IP.BILL.CANCEL.ADD");
    const data = cancelEntrySchema.parse(input);
    return changeAccount(actor, admissionId, async ({ conn, admission, categories, entries }) => {
      const entry = await ipBillRepository.getEntryForUpdate(entryId, conn);
      if (!entry || entry.admissionId !== admission.id) throw new AppError("Entry not found.", { code: "IP_ENTRY_NOT_FOUND", status: 404 });
      if (entry.status !== "ACTIVE") throw refuse("This entry is already cancelled.", "IP_ENTRY_CANCELLED");
      if (cancelBreaksLedger(categories, entries, entry.id)) throw refuse("This entry cannot be cancelled: money was already given back or adjusted against it. Cancel that first.", "IP_ENTRY_IN_USE");
      if (!(await ipBillRepository.cancelEntry(entry.id, { userId: actor.id, reason: data.reason }, conn))) throw refuse("This entry is already cancelled.", "IP_ENTRY_CANCELLED");
      await audit(actor, conn, { eventType: "IP_ENTRY_CANCELLED", entityId: entry.id, summary: `${entry.entryType} ${entry.amount} cancelled on ${admission.ipNo}`, oldValues: { status: "ACTIVE" }, newValues: { status: "CANCELLED", reason: data.reason } });
      return { id: entry.id };
    });
  },

  // A receipt or a refund slip for printing.
  async receipt(actor, admissionId, entryId) {
    await requirePermission(actor, "IP.BILL.PRINT");
    const admission = await loadAdmission(actor, admissionId);
    const entry = await ipBillRepository.getEntry(entryId);
    if (!entry || entry.admissionId !== admission.id || !entry.documentNo) throw new AppError("Receipt not found.", { code: "IP_ENTRY_NOT_FOUND", status: 404 });
    return { admission, entry };
  },

  // An interim bill: the charges by category as they stand now, with the account, saved as a numbered statement that is never changed.
  async generateInterim(actor, admissionId) {
    await requirePermission(actor, "IP.BILL.ADD");
    return changeAccount(actor, admissionId, ({ conn, admission, categories, account }) => saveBill(actor, conn, admission, categories, account, "INTERIM"));
  },

  // For the discharge service, inside its transaction (it has checked the right and locked the admission): the account as it stands.
  async accountInTransaction(actor, conn, admissionId) {
    const admission = await loadAdmission(actor, admissionId, conn);
    return { admission, ...(await accountOf(admission.id, conn)) };
  },

  // For the discharge service, inside its transaction: the final bill of the account as it stands (numbered from the final bill series).
  async finalBillInTransaction(actor, conn, admissionId) {
    const { admission, categories, account } = await this.accountInTransaction(actor, conn, admissionId);
    const saved = await saveBill(actor, conn, admission, categories, account, "FINAL");
    return { ...saved, account };
  },

  // The newest final bill of an admission (its totals), or null.
  async latestFinalBill(admissionId, conn) {
    const bills = await ipBillRepository.listBills(admissionId, conn);
    return bills.find((b) => b.billType === "FINAL") ?? null;
  },

  async statement(actor, admissionId, billId) {
    await requirePermission(actor, "IP.BILL.PRINT");
    const admission = await loadAdmission(actor, admissionId);
    const bill = await ipBillRepository.getBill(billId);
    if (!bill || bill.admissionId !== admission.id) throw new AppError("Bill not found.", { code: "IP_BILL_NOT_FOUND", status: 404 });
    return { admission, bill };
  },

  // ---- insurance authorizations (the insurer's approval of the cost; kept as a record, the claim itself is not handled here) ----
  async addAuth(actor, admissionId, input) {
    await requirePermission(actor, "IP.BILL.ADD");
    const data = authSchema.parse(input);
    return changeAccount(actor, admissionId, async ({ conn, admission }) => {
      const id = await ipBillRepository.insertAuth({ campusId: actor.activeCampusId, admissionId: admission.id, insurer: data.insurer, policyNo: data.policyNo, authNo: data.authNo, approvedAmount: data.approvedAmount, status: data.status, remarks: data.remarks, createdBy: actor.id }, conn);
      await audit(actor, conn, { eventType: "IP_INSURANCE_AUTH_ADDED", entityType: "ip_insurance_auths", entityId: id, summary: `Insurance authorization (${data.insurer}) on ${admission.ipNo}`, newValues: { status: data.status, approvedAmount: data.approvedAmount } });
      return { id };
    });
  },

  async updateAuth(actor, admissionId, authId, input) {
    await requirePermission(actor, "IP.BILL.ADD");
    const data = authUpdateSchema.parse(input);
    return changeAccount(actor, admissionId, async ({ conn, admission }) => {
      const auth = await ipBillRepository.getAuthForUpdate(authId, conn);
      if (!auth || auth.admissionId !== admission.id) throw new AppError("Authorization not found.", { code: "IP_AUTH_NOT_FOUND", status: 404 });
      const next = { authNo: data.authNo ?? auth.authNo, approvedAmount: data.approvedAmount ?? auth.approvedAmount, status: data.status ?? auth.status, remarks: data.remarks ?? auth.remarks, updatedBy: actor.id };
      await ipBillRepository.updateAuth(auth.id, next, conn);
      await audit(actor, conn, { eventType: "IP_INSURANCE_AUTH_UPDATED", entityType: "ip_insurance_auths", entityId: auth.id, summary: `Insurance authorization updated on ${admission.ipNo}`, oldValues: { status: auth.status, approvedAmount: auth.approvedAmount }, newValues: { status: next.status, approvedAmount: next.approvedAmount } });
      return { id: auth.id };
    });
  },
};
