import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { numberingService } from "@/features/numbering-series/services/numberingService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import * as ipPartBillRepository from "@/features/ip-part-bill/repositories/ipPartBillRepository";
import { buildPartBill } from "@/features/ip-part-bill/rules/part-bill-rules";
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


// The lines of an interim bill: one for each category of the account.
const interimLines = (categories) => categories.map((c) => ({ category: c.category.slice(0, 40), description: c.source === "ROOM_RENT" ? "Room rent" : c.source === "PHARMACY" ? "Medicines issued less returned" : c.category, amount: c.net }));

// The lines of a final bill: the stay by procedure category (the part bill's grouping) with gross, discount and net. The categories are read separately from
// the account, so a bill that would not add up to the account is refused.
async function finalLines(admissionId, account, conn) {
  const sources = await ipPartBillRepository.listSources(admissionId, todayInClinic(), conn);
  const { categories, totals } = buildPartBill({ sources, entries: [] });
  if (toPaise(totals.gross) !== toPaise(account.gross) || toPaise(totals.net) !== toPaise(account.charges)) throw refuse("The charges by category do not add up to the account, so the final bill was not made. Please report this.", "IP_BILL_MISMATCH");
  return categories.map((c) => ({ category: c.category, description: c.category, amount: c.net, grossAmount: c.gross, discountAmount: c.discount }));
}

// Saves a numbered statement of the account with its lines. INTERIM uses the interim series, FINAL the final bill series.
async function saveBill(actor, conn, admission, lines, account, billType, requestId = null) {
  if (lines.length === 0) throw refuse("There is nothing charged yet to bill.", "IP_NOTHING_TO_BILL");
  const final = billType === "FINAL";
  const { formatted } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: final ? "IP_FINAL_BILL" : "IP_BILL" });
  const billId = await ipBillRepository.insertBill(
    { campusId: actor.activeCampusId, admissionId: admission.id, billNo: formatted, billType, requestId, gross: account.gross, lineDiscount: account.lineDiscount, accountDiscount: account.accountDiscount, netPayable: account.netPayable, received: account.received, depositHeld: account.depositHeld, balance: account.balance, generatedBy: actor.id },
    conn,
  );
  let lineNo = 1;
  for (const line of lines) await ipBillRepository.insertBillLine({ billId, lineNo: lineNo++, ...line }, conn);
  await audit(actor, conn, { eventType: final ? "IP_FINAL_BILL_MADE" : "IP_INTERIM_BILL_MADE", entityId: billId, entityType: "ip_interim_bills", summary: `${final ? "Final" : "Interim"} bill ${formatted} for ${admission.ipNo}`, newValues: { netPayable: account.netPayable, balance: account.balance } });
  return { id: billId, billNo: formatted };
}

const inLabel = { ADVANCE: "Advance", DEPOSIT: "Deposit", PAYMENT: "Payment" };

// The money rules, on a locked admission with its fresh account ({ conn, admission, account }). The caller has checked the right and validated the input.
async function receiveIn(actor, { conn, admission, account }, data) {
  if (data.type === "PAYMENT" && toPaise(data.amount) > account.paise.balance) throw refuse(`A payment cannot be more than the outstanding amount (${account.maxPayment}). Take the rest as an advance.`, "IP_PAYMENT_TOO_MUCH");
  const { formatted } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: "PAYMENT" });
  const id = await ipBillRepository.insertEntry({ campusId: actor.activeCampusId, admissionId: admission.id, entryType: data.type, amount: data.amount, mode: data.mode, reference: data.reference, documentNo: formatted, reason: null, createdBy: actor.id }, conn);
  await audit(actor, conn, { eventType: "IP_MONEY_RECEIVED", entityId: id, summary: `${inLabel[data.type]} ${data.amount} received on ${admission.ipNo} (${formatted})`, newValues: { type: data.type, amount: data.amount, mode: data.mode } });
  return { id, documentNo: formatted };
}

async function adjustDepositIn(actor, { conn, admission, account }, data) {
  const paise = toPaise(data.amount);
  if (paise > account.paise.depositHeld) throw refuse(`Only ${fromPaise(account.paise.depositHeld)} is held as a deposit.`, "IP_DEPOSIT_SHORT");
  if (paise > account.paise.balance) throw refuse(`Only ${account.maxPayment} is outstanding.`, "IP_ADJUST_TOO_MUCH");
  const id = await ipBillRepository.insertEntry({ campusId: actor.activeCampusId, admissionId: admission.id, entryType: "DEPOSIT_ADJUST", amount: data.amount, mode: null, reference: null, documentNo: null, reason: data.reason, createdBy: actor.id }, conn);
  await audit(actor, conn, { eventType: "IP_DEPOSIT_ADJUSTED", entityId: id, summary: `Deposit ${data.amount} adjusted on ${admission.ipNo}`, newValues: { amount: data.amount } });
  return { id };
}

async function discountIn(actor, { conn, admission, account }, data) {
  if (toPaise(data.amount) > toPaise(account.discountable)) throw refuse(`A discount cannot be more than what is still owed (${account.discountable}).`, "IP_DISCOUNT_TOO_MUCH");
  const id = await ipBillRepository.insertEntry({ campusId: actor.activeCampusId, admissionId: admission.id, entryType: "DISCOUNT", amount: data.amount, mode: null, reference: null, documentNo: null, reason: data.reason, createdBy: actor.id }, conn);
  await audit(actor, conn, { eventType: "IP_DISCOUNT_GIVEN", entityId: id, summary: `Discount ${data.amount} on ${admission.ipNo}`, newValues: { amount: data.amount, reason: data.reason } });
  return { id };
}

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
    return changeAccount(actor, admissionId, (state) => receiveIn(actor, state, data));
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
    return changeAccount(actor, admissionId, (state) => adjustDepositIn(actor, state, data));
  },

  // A discount on the whole account, with its reason: never more than what is still owed.
  async discount(actor, admissionId, input) {
    await requirePermission(actor, "IP.BILL.DISCOUNT.ADD");
    const data = discountSchema.parse(input);
    return changeAccount(actor, admissionId, (state) => discountIn(actor, state, data));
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
    return changeAccount(actor, admissionId, ({ conn, admission, categories, account }) => saveBill(actor, conn, admission, interimLines(categories), account, "INTERIM"));
  },

  // For the IP advance feature, which has checked its own right: opens the transaction, locks the admission and hands over { conn, admission, categories,
  // entries, account }. The ledger is still written only by this service (the two methods below).
  async withLockedAccount(actor, admissionId, fn) {
    return changeAccount(actor, admissionId, fn);
  },

  // The account figures of an admission (what is owed, advances, received, balance), for a screen that has checked its own right. Not audited here.
  async accountSummary(admissionId) {
    const { account } = await accountOf(admissionId);
    return { netPayable: account.netPayable, advance: account.advance, received: account.received, balance: account.balance, refundable: account.refundable };
  },

  // Inside that transaction: one ADVANCE entry for each line of an advance (lines of the validated advance), all under the advance's number.
  // Returns the entry ids. The caller has checked the right and that the admission may take an advance.
  async addAdvanceEntries(actor, conn, admission, { advanceId, advanceNo, lines }) {
    const ids = [];
    for (const l of lines) {
      const id = await ipBillRepository.insertEntry({ campusId: actor.activeCampusId, admissionId: admission.id, advanceId, entryType: "ADVANCE", amount: l.amount, mode: l.mode, reference: l.reference, instrumentType: l.instrumentType, bank: l.bank, instrumentDate: l.instrumentDate, cardLast4: l.cardLast4, machine: l.machine, documentNo: advanceNo, reason: null, createdBy: actor.id }, conn);
      await audit(actor, conn, { eventType: "IP_MONEY_RECEIVED", entityId: id, summary: `Advance ${l.amount} received on ${admission.ipNo} (${advanceNo})`, newValues: { type: "ADVANCE", amount: l.amount, mode: l.mode, advanceId } });
      ids.push(id);
    }
    return ids;
  },

  // Inside that transaction: cancels every entry of an advance that still stands, with the reason. Refused (409) when money from them was already given back
  // or adjusted (the ledger would no longer add up). `state` is what withLockedAccount handed over. Returns how many entries were cancelled.
  async cancelAdvanceEntries(actor, conn, admission, { advanceId, reason, categories, entries }) {
    const mine = await ipBillRepository.listAdvanceEntriesForUpdate(advanceId, conn);
    if (mine.length > 0 && cancelBreaksLedger(categories, entries, mine.map((e) => e.id))) throw refuse("This advance cannot be cancelled: money from it was already given back or adjusted. Cancel that first.", "IP_ENTRY_IN_USE");
    for (const e of mine) {
      if (!(await ipBillRepository.cancelEntry(e.id, { userId: actor.id, reason }, conn))) throw refuse("This advance was just changed by someone else. Refresh and try again.", "IP_ENTRY_CANCELLED");
      await audit(actor, conn, { eventType: "IP_ENTRY_CANCELLED", entityId: e.id, summary: `ADVANCE ${e.amount} cancelled on ${admission.ipNo}`, oldValues: { status: "ACTIVE" }, newValues: { status: "CANCELLED", reason, advanceId } });
    }
    return mine.length;
  },

  // For the discharge billing service, inside its transaction on the locked admission (it has checked the rights and validated). `state` is
  // { conn, admission, account }; read the account again with accountInTransaction before the next of these.
  discountIn: (actor, state, data) => discountIn(actor, state, data),
  adjustDepositIn: (actor, state, data) => adjustDepositIn(actor, state, data),
  receivePaymentIn: (actor, state, data) => receiveIn(actor, state, { ...data, type: "PAYMENT" }),

  // For the discharge service, inside its transaction (it has checked the right and locked the admission): the account as it stands.
  async accountInTransaction(actor, conn, admissionId) {
    const admission = await loadAdmission(actor, admissionId, conn);
    return { admission, ...(await accountOf(admission.id, conn)) };
  },

  // For the discharge service, inside its transaction: the final bill of the account as it stands (numbered from the final bill series).
  // requestId (Discharge billing) lets one save make only one bill.
  async finalBillInTransaction(actor, conn, admissionId, { requestId = null } = {}) {
    const { admission, account } = await this.accountInTransaction(actor, conn, admissionId);
    const saved = await saveBill(actor, conn, admission, await finalLines(admission.id, account, conn), account, "FINAL", requestId);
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
