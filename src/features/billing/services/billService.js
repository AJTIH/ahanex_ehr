import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { numberingService } from "@/features/numbering-series/services/numberingService";
import * as patientRepository from "@/features/patient/repositories/patientRepository";
import { consultationService } from "@/features/consultation/services/consultationService";
import * as procedureRepository from "@/features/procedure/repositories/procedureRepository";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import * as billRepository from "@/features/billing/repositories/billRepository";
import { balanceOf, computeBill, fromPaise, paymentStatus, rateInRange, toPaise } from "@/features/billing/rules/bill-rules";
import { addPaymentsSchema, cancelBillSchema, createBillSchema, refundSchema, searchBillsSchema } from "@/features/billing/validations/bill-validation";

// The one owner of bills, bill_lines, bill_payments and bill_refunds. Order inside every write: permission -> validate -> business
// rules -> one transaction (numbers + rows + audit). The server works out every amount itself; what the screen sends is only checked.
// Nothing here is edited or deleted: a payment, a refund and a cancellation are new rows, and a cancelled bill stays on the record.

const SERIES = { BILL: "INVOICE", RECEIPT: "PAYMENT", CREDIT_NOTE: "REFUND" };

const billNotFound = () => new AppError("Bill not found.", { code: "BILL_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}

// The payments of one save: each gets a receipt number from the PAYMENT series; the audit row names the receipt and the money only.
async function takePayments(conn, actor, bill, payments) {
  const taken = [];
  for (const payment of payments) {
    const { formatted: receiptNo } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: SERIES.RECEIPT });
    const id = await billRepository.insertPayment({ campusId: actor.activeCampusId, billId: bill.id, receiptNo, amount: payment.amount, mode: payment.mode, reference: payment.reference, receivedBy: actor.id }, conn);
    await audit(actor, conn, {
      eventType: "BILL_PAYMENT_TAKEN",
      entityType: "bill_payments",
      entityId: id,
      summary: `Payment ${receiptNo} taken for bill ${bill.billNo}`,
      newValues: { billId: bill.id, receiptNo, mode: payment.mode, amount: payment.amount },
    });
    taken.push({ id, receiptNo, amount: payment.amount, mode: payment.mode });
  }
  return taken;
}

const paidPaise = (payments) => payments.reduce((t, p) => t + toPaise(p.amount), 0);

// Locks the bill, reads it fresh and checks it belongs to this campus.
async function loadLocked(actor, billId, conn) {
  await billRepository.lockBill(billId, conn);
  const bill = await billRepository.getBill(billId, conn);
  if (!bill || bill.campusId !== Number(actor.activeCampusId)) throw billNotFound();
  return bill;
}

// Cancels a standing bill with a credit note (the REFUND series) inside the caller's transaction; used by cancel() and by the edit of a bill.
async function markBillCancelled(actor, conn, bill, reason) {
  const { formatted: creditNoteNo } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: SERIES.CREDIT_NOTE });
  const done = await billRepository.markCancelled({ id: bill.id, userId: actor.id, reason, creditNoteNo }, conn);
  if (!done) throw errors.conflict("This bill was just cancelled by someone else.");
  await audit(actor, conn, {
    eventType: "BILL_CANCELLED",
    entityType: "bills",
    entityId: bill.id,
    summary: `Bill ${bill.billNo} cancelled, credit note ${creditNoteNo}`,
    newValues: { billId: bill.id, creditNoteNo, reason, creditNoteAmount: bill.totalAmount, paid: bill.paidAmount },
  });
  return creditNoteNo;
}

export const billService = {
  // What the billing screen needs: the procedures that can be billed today (active, with group, category, rate, min and max) and what
  // this user may do on a bill (discount, take payment), so the screen shows only what the server will accept.
  async formOptions(actor) {
    await requirePermission(actor, "BILL.ADD");
    const procedures = await procedureRepository.listProcedures(actor.activeCampusId, { activeOnly: true });
    const groups = new Map();
    const categories = new Map();
    for (const p of procedures) {
      groups.set(p.groupId, { id: p.groupId, name: p.groupName });
      categories.set(p.categoryId, { id: p.categoryId, name: p.categoryName, groupId: p.groupId });
    }
    return {
      groups: [...groups.values()].sort((a, b) => a.name.localeCompare(b.name)),
      categories: [...categories.values()].sort((a, b) => a.name.localeCompare(b.name)),
      procedures: procedures.map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        groupId: p.groupId,
        categoryId: p.categoryId,
        rate: p.rate,
        minAmount: p.minAmount,
        maxAmount: p.maxAmount,
      })),
      pending: hasPermission(actor, "BILL.PENDING.VIEW") ? await consultationService.pendingProcedureRequests(actor) : [],
      canPrint: hasPermission(actor, "BILL.PRINT"),
      canEditBills: hasPermission(actor, "BILL.CANCEL.ADD") && hasPermission(actor, "BILL.VIEW"),
      canDiscount: hasPermission(actor, "BILL.DISCOUNT.ADD"),
      canTakePayments: hasPermission(actor, "BILL.PAYMENT.ADD"),
    };
  },

  // One bill with its lines, payments and refunds, for the bill page and the printed copy. Another campus's bill does not exist for this user.
  async get(actor, id) {
    await requirePermission(actor, "BILL.VIEW");
    const detail = await billRepository.getBillDetail(id);
    if (!detail || detail.campusId !== Number(actor.activeCampusId)) throw billNotFound();
    const paid = detail.payments.reduce((t, p) => t + toPaise(p.amount), 0);
    const refunded = detail.refunds.reduce((t, r) => t + toPaise(r.amount), 0);
    const cancelled = detail.status === "CANCELLED";
    return {
      ...detail,
      paidAmount: fromPaise(paid),
      refundedAmount: fromPaise(refunded),
      balance: cancelled ? "0.00" : balanceOf(detail.totalAmount, fromPaise(paid)),
      refundDue: cancelled ? fromPaise(Math.max(paid - refunded, 0)) : "0.00",
    };
  },

  // Today's bills of the campus, newest first, each with what was paid, what is left and what is still to be returned.
  async listToday(actor) {
    await requirePermission(actor, "BILL.VIEW");
    const bills = await billRepository.listBillsOn(actor.activeCampusId, todayInClinic());
    return bills.map((b) => ({
      ...b,
      paymentStatus: paymentStatus(b),
      balance: b.status === "CANCELLED" ? "0.00" : balanceOf(b.totalAmount, b.paidAmount),
      refundDue: b.status === "CANCELLED" ? balanceOf(b.paidAmount, b.refundedAmount) : "0.00",
    }));
  },

  // A bill loaded back into the billing screen to be edited: only a standing bill with no payment on it, by a user who may also cancel it.
  // Line discounts come back as rupee amounts (the type typed on the day is not kept), with their reasons.
  async getForEdit(actor, id) {
    await requirePermission(actor, "BILL.ADD");
    await requirePermission(actor, "BILL.CANCEL.ADD");
    const bill = await this.get(actor, id);
    if (bill.status !== "ACTIVE") throw errors.validation("A cancelled bill cannot be edited.");
    if (toPaise(bill.paidAmount) > 0) throw errors.validation("A bill with payments cannot be edited. Cancel it with a refund, then make a new bill.");
    const requests = await consultationService.requestsBilledOnBill(actor, id);
    return {
      id: bill.id,
      billNo: bill.billNo,
      patient: bill.patient ? { id: bill.patient.id, uhid: bill.patient.uhid, fullName: bill.patient.name, mobileNo: bill.patient.mobile ?? "" } : null,
      walkIn: bill.patient ? null : { name: bill.walkInName ?? "", mobile: bill.walkInMobile ?? "", age: bill.walkInAge == null ? "" : String(bill.walkInAge), sex: bill.walkInSex ?? "", address: bill.walkInAddress ?? "" },
      lines: bill.lines.map((l) => ({
        procedureId: l.procedureId,
        quantity: l.quantity,
        rate: l.rate,
        discount: toPaise(l.discountAmount) > 0 ? { type: "AMOUNT", value: l.discountAmount } : null,
        discountReason: toPaise(l.discountAmount) > 0 ? l.discountReason : null,
        requestIds: requests.filter((r) => r.billLineId === l.lineId).map((r) => r.id),
      })),
      billDiscount: toPaise(bill.billDiscountAmount) > 0 ? { type: "AMOUNT", value: bill.billDiscountAmount, reason: bill.billDiscountReason ?? "" } : null,
    };
  },

  // Saved bills of a date range with search and a status filter, one page at a time (the range is at most 92 days).
  async search(actor, input) {
    await requirePermission(actor, "BILL.VIEW");
    const f = searchBillsSchema.parse(input ?? {});
    const result = await billRepository.searchBills({ campusId: actor.activeCampusId, ...f });
    return {
      ...result,
      page: f.page,
      rows: result.rows.map((b) => ({
        ...b,
        paymentStatus: paymentStatus(b),
        balance: b.status === "CANCELLED" ? "0.00" : balanceOf(b.totalAmount, b.paidAmount),
        refundDue: b.status === "CANCELLED" ? balanceOf(b.paidAmount, b.refundedAmount) : "0.00",
      })),
    };
  },

  async create(actor, input) {
    await requirePermission(actor, "BILL.ADD");
    const data = createBillSchema.parse(input);
    const hasDiscount = Boolean(data.discount) || data.lines.some((l) => l.discount);
    if (hasDiscount) await requirePermission(actor, "BILL.DISCOUNT.ADD");
    if (data.payments.length > 0) await requirePermission(actor, "BILL.PAYMENT.ADD");

    if (data.patientId === null && data.lines.some((l) => l.requestIds.length > 0)) throw errors.validation("Procedure requests can only be billed to the registered patient.");
    if (data.patientId !== null) {
      const patient = await patientRepository.getPatientById(data.patientId);
      if (!patient || patient.campusId !== Number(actor.activeCampusId)) throw errors.validation("Patient not found.");
      if (!patient.isActive) throw errors.validation("This patient is inactive. Reactivate the patient first.");
    }

    try {
      return await withTransaction(async (conn) => {
        // An edited bill: the old one is cancelled first (its credit note, its consultation requests are freed) and the new one takes its place.
        let replaced = null;
        if (data.replacesBillId) {
          await requirePermission(actor, "BILL.CANCEL.ADD");
          const old = await loadLocked(actor, data.replacesBillId, conn);
          if (old.status !== "ACTIVE") throw errors.validation("This bill is already cancelled.");
          if (toPaise(old.paidAmount) > 0) throw errors.validation("A bill with payments cannot be edited. Cancel it with a refund, then make a new bill.");
          const creditNoteNo = await markBillCancelled(actor, conn, old, `Edited: replaced by a new bill`);
          replaced = { billNo: old.billNo, creditNoteNo };
        }
        // The procedures are read inside the transaction, so a rate changed a moment ago is what is checked here.
        const found = await procedureRepository.getProceduresForBill(actor.activeCampusId, data.lines.map((l) => l.procedureId), conn);
        const byId = new Map(found.map((p) => [p.id, p]));
        for (const line of data.lines) {
          const procedure = byId.get(line.procedureId);
          if (!procedure) throw errors.validation("A procedure on the bill was not found.");
          if (!procedure.isActive) throw errors.validation(`${procedure.name} is no longer in use. Remove it from the bill.`);
          if (!rateInRange(line.rate, procedure.minAmount, procedure.maxAmount)) {
            throw errors.validation(`${procedure.name}: the rate must be between ${formatRupees(procedure.minAmount)} and ${formatRupees(procedure.maxAmount)}.`);
          }
        }

        const worked = computeBill(data.lines, data.discount);
        if (worked.problems.length > 0) throw errors.validation(worked.problems[0]);
        if (paidPaise(data.payments) > toPaise(worked.total)) throw errors.validation(`The payments are more than the bill total of ${formatRupees(worked.total)}.`);

        const { formatted: billNo } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: SERIES.BILL });
        const billId = await billRepository.insertBill(
          {
            campusId: actor.activeCampusId,
            billNo,
            patientId: data.patientId,
            walkInName: data.walkInName,
            walkInMobile: data.walkInMobile,
            walkInAge: data.walkInAge,
            walkInSex: data.walkInSex,
            walkInAddress: data.walkInAddress,
            billDate: todayInClinic(),
            grossAmount: worked.gross,
            lineDiscountTotal: worked.lineDiscountTotal,
            billDiscountAmount: worked.billDiscount,
            billDiscountReason: data.discountReason,
            totalAmount: worked.total,
            createdBy: actor.id,
          },
          conn,
        );
        for (const [index, line] of data.lines.entries()) {
          const procedure = byId.get(line.procedureId);
          const w = worked.lines[index];
          const lineId = await billRepository.insertLine(
            {
              billId,
              lineNo: index + 1,
              procedureId: procedure.id,
              procedureCode: procedure.code,
              procedureName: procedure.name,
              groupName: procedure.groupName,
              categoryName: procedure.categoryName,
              quantity: line.quantity,
              rate: line.rate,
              amount: w.amount,
              discountAmount: w.discount,
              discountReason: toPaise(w.discount) > 0 ? line.discountReason : null,
              netAmount: w.net,
            },
            conn,
          );
          if (line.requestIds.length > 0) await consultationService.claimProcedureRequests(actor, conn, { patientId: data.patientId, procedureId: procedure.id, requestIds: line.requestIds, billLineId: lineId });
        }
        // The audit row names the bill and the money, never the patient's details.
        await audit(actor, conn, {
          eventType: "BILL_CREATED",
          entityType: "bills",
          entityId: billId,
          summary: `Bill ${billNo} created`,
          newValues: {
            billNo,
            patientId: data.patientId,
            direct: data.patientId === null,
            replacesBillNo: replaced?.billNo ?? null,
            lineCount: data.lines.length,
            requestCount: data.lines.reduce((t, l) => t + l.requestIds.length, 0),
            grossAmount: worked.gross,
            lineDiscountTotal: worked.lineDiscountTotal,
            billDiscountAmount: worked.billDiscount,
            totalAmount: worked.total,
          },
        });
        if (hasDiscount && (toPaise(worked.lineDiscountTotal) > 0 || toPaise(worked.billDiscount) > 0)) {
          await audit(actor, conn, {
            eventType: "BILL_DISCOUNT_GIVEN",
            entityType: "bills",
            entityId: billId,
            summary: `Discount given on bill ${billNo}`,
            newValues: { lineDiscountTotal: worked.lineDiscountTotal, billDiscountAmount: worked.billDiscount, billReason: data.discountReason },
          });
        }
        const payments = await takePayments(conn, actor, { id: billId, billNo }, data.payments);
        const paid = fromPaise(paidPaise(data.payments));
        return { id: billId, billNo, totalAmount: worked.total, paidAmount: paid, balance: balanceOf(worked.total, paid), payments, replaced };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("The bill could not be saved because a number is already used. Try again.");
      throw error;
    }
  },

  // More money for a bill that stands and is not fully paid. The payments may not pass the balance.
  async addPayments(actor, billId, input) {
    await requirePermission(actor, "BILL.PAYMENT.ADD");
    const data = addPaymentsSchema.parse(input);
    return withTransaction(async (conn) => {
      const bill = await loadLocked(actor, billId, conn);
      if (bill.status !== "ACTIVE") throw errors.validation("Payments can only be taken for a bill that stands.");
      const balance = toPaise(bill.totalAmount) - toPaise(bill.paidAmount);
      if (balance <= 0) throw errors.validation("This bill is already paid.");
      if (paidPaise(data.payments) > balance) throw errors.validation(`The balance is only ${formatRupees(fromPaise(balance))}.`);
      const payments = await takePayments(conn, actor, bill, data.payments);
      return { billId: bill.id, payments, balance: fromPaise(balance - paidPaise(data.payments)) };
    });
  },

  // Cancels a bill that stands. It gets a credit note number (REFUND series) for its whole value. Money already received is returned in the
  // same step (needs the refund right) or left due and returned later with refund(). A bill that is already cancelled cannot be cancelled again.
  async cancel(actor, billId, input) {
    await requirePermission(actor, "BILL.CANCEL.ADD");
    const data = cancelBillSchema.parse(input);
    return withTransaction(async (conn) => {
      const bill = await loadLocked(actor, billId, conn);
      if (bill.status !== "ACTIVE") throw errors.validation("This bill is already cancelled.");
      const paid = toPaise(bill.paidAmount);

      let refund = null;
      if (data.refund && paid > 0) await requirePermission(actor, "BILL.REFUND.ADD");

      const creditNoteNo = await markBillCancelled(actor, conn, bill, data.reason);

      if (data.refund && paid > 0) {
        const amount = fromPaise(paid);
        const id = await billRepository.insertRefund({ campusId: actor.activeCampusId, billId: bill.id, amount, mode: data.refund.mode, reference: data.refund.reference, refundedBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "BILL_REFUND_GIVEN",
          entityType: "bill_refunds",
          entityId: id,
          summary: `Refund given for bill ${bill.billNo}`,
          newValues: { billId: bill.id, creditNoteNo, mode: data.refund.mode, amount },
        });
        refund = { id, amount, mode: data.refund.mode };
      }
      return { billId: bill.id, billNo: bill.billNo, creditNoteNo, refund, refundDue: fromPaise(paid - (refund ? paid : 0)) };
    });
  },

  // Money given back later for a cancelled bill. Part or all of what is still due; never more than was paid.
  async refund(actor, billId, input) {
    await requirePermission(actor, "BILL.REFUND.ADD");
    const data = refundSchema.parse(input);
    return withTransaction(async (conn) => {
      const bill = await loadLocked(actor, billId, conn);
      if (bill.status !== "CANCELLED") throw errors.validation("Money is only returned for a cancelled bill.");
      const due = toPaise(bill.paidAmount) - toPaise(bill.refundedAmount);
      if (due <= 0) throw errors.validation("Nothing is left to return for this bill.");
      if (toPaise(data.amount) > due) throw errors.validation(`Only ${formatRupees(fromPaise(due))} is left to return.`);
      const id = await billRepository.insertRefund({ campusId: actor.activeCampusId, billId: bill.id, amount: data.amount, mode: data.mode, reference: data.reference, refundedBy: actor.id }, conn);
      await audit(actor, conn, {
        eventType: "BILL_REFUND_GIVEN",
        entityType: "bill_refunds",
        entityId: id,
        summary: `Refund given for bill ${bill.billNo}`,
        newValues: { billId: bill.id, creditNoteNo: bill.creditNoteNo, mode: data.mode, amount: data.amount },
      });
      return { billId: bill.id, refundId: id, refundDue: fromPaise(due - toPaise(data.amount)) };
    });
  },
};
