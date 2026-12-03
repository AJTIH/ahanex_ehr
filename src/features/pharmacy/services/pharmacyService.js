import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { numberingService } from "@/features/numbering-series/services/numberingService";
import * as patientRepository from "@/features/patient/repositories/patientRepository";
import * as stockRepository from "@/features/inventory/repositories/stockRepository";
import { addDays, expiryState } from "@/features/inventory/rules/stock-rules";
import { stockService } from "@/features/inventory/services/stockService";
import { balanceOf, computeBill, fromPaise, paymentStatus, toPaise } from "@/features/billing/rules/bill-rules";
import * as pharmacyRepository from "@/features/pharmacy/repositories/pharmacyRepository";
import { PRESCRIPTION_WINDOW_DAYS, remainingToDispense } from "@/features/pharmacy/rules/pharmacy-rules";
import { addPaymentsSchema, cancelSaleSchema, createSaleSchema, refundSchema } from "@/features/pharmacy/validations/pharmacy-validation";

// The one owner of pharmacy sales, their lines, payments and refunds. Stock is taken from the batch and put back ONLY through stockService,
// with a ledger row, in the sale's own transaction. Order inside every write: permission -> validate -> business rules -> one transaction
// (numbers + rows + stock + audit). The server prices every line itself: the rate is the batch's MRP, never a value sent by the screen.
// Nothing is edited or deleted: a payment, a refund and a cancellation are new rows, and a cancelled sale stays on the record.

const SERIES = { SALE: "PHARMACY_SALE", RECEIPT: "PAYMENT", CREDIT_NOTE: "REFUND" };
const saleNotFound = () => new AppError("Sale not found.", { code: "SALE_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "pharmacy_sales", ...entry }, conn);
}

async function takePayments(conn, actor, sale, payments) {
  const taken = [];
  for (const payment of payments) {
    const { formatted: receiptNo } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: SERIES.RECEIPT });
    const id = await pharmacyRepository.insertPayment({ campusId: actor.activeCampusId, saleId: sale.id, receiptNo, amount: payment.amount, mode: payment.mode, reference: payment.reference, receivedBy: actor.id }, conn);
    await audit(actor, conn, {
      eventType: "PHARMACY_PAYMENT_TAKEN",
      entityType: "pharmacy_payments",
      entityId: id,
      summary: `Payment ${receiptNo} taken for sale ${sale.saleNo}`,
      newValues: { saleId: sale.id, receiptNo, mode: payment.mode, amount: payment.amount },
    });
    taken.push({ id, receiptNo, amount: payment.amount, mode: payment.mode });
  }
  return taken;
}

const paidPaise = (payments) => payments.reduce((t, p) => t + toPaise(p.amount), 0);

async function loadLocked(actor, saleId, conn) {
  await pharmacyRepository.lockSale(saleId, conn);
  const sale = await pharmacyRepository.getSale(saleId, conn);
  if (!sale || sale.campusId !== Number(actor.activeCampusId)) throw saleNotFound();
  return sale;
}

export const pharmacyService = {
  // What the sale screen needs: the medicines that can be sold today (stock on hand, batches that have not expired) with each batch's number,
  // expiry, quantity and MRP, and what this user may do on a sale (discount, take payment).
  async formOptions(actor) {
    await requirePermission(actor, "PHARM.ADD");
    const today = todayInClinic();
    const batches = await stockRepository.listStockedBatches(actor.activeCampusId);
    const items = new Map();
    for (const b of batches) {
      const state = expiryState(b.expiryDate, today);
      if (state === "EXPIRED") continue;
      const entry = items.get(b.itemId) ?? { id: b.itemId, code: b.itemCode, name: b.itemName, unit: b.unit, batches: [] };
      entry.batches.push({ id: b.id, batchNo: b.batchNo, expiryDate: b.expiryDate, qtyOnHand: b.qtyOnHand, mrp: b.mrp, nearExpiry: state === "NEAR" });
      items.set(b.itemId, entry);
    }
    return {
      today,
      pending: hasPermission(actor, "PHARM.PENDING.VIEW") ? await pharmacyService.pendingPrescriptions(actor) : [],
      canPrint: hasPermission(actor, "PHARM.PRINT"),
      items: [...items.values()].sort((a, b) => a.name.localeCompare(b.name)),
      canDiscount: hasPermission(actor, "PHARM.DISCOUNT.ADD"),
      canTakePayments: hasPermission(actor, "PHARM.PAYMENT.ADD"),
    };
  },

  // The medicines doctors prescribed (consultations completed in the last 30 days) that are not fully dispensed yet, one block per patient, for the
  // pending list of the counter. Only what the counter needs (patient, visit, medicine, quantities). Reading it is audited.
  async pendingPrescriptions(actor) {
    await requirePermission(actor, "PHARM.ADD");
    await requirePermission(actor, "PHARM.PENDING.VIEW");
    const rows = await pharmacyRepository.listPendingPrescriptions(actor.activeCampusId, addDays(todayInClinic(), -PRESCRIPTION_WINDOW_DAYS));
    const byPatient = new Map();
    for (const r of rows) {
      const group = byPatient.get(r.patientId) ?? { patientId: r.patientId, visitId: r.visitId, uhid: r.uhid, patientName: r.patientName, visitDate: r.visitDate, doctorName: r.doctorName, visitNo: r.visitNo, lines: [] };
      group.lines.push({ prescriptionId: r.prescriptionId, itemId: r.itemId, medicineName: r.medicineName, remaining: remainingToDispense(r.quantity, r.dispensed), quantity: r.quantity });
      byPatient.set(r.patientId, group);
    }
    const { ip } = await getRequestContext();
    await auditService.recordSafe({
      actorUserId: actor.id,
      campusId: actor.activeCampusId,
      ipAddress: ip,
      eventType: "PENDING_PRESCRIPTIONS_VIEWED",
      entityType: "pharmacy_sales",
      summary: "Pending prescriptions listed at the pharmacy counter",
    });
    return [...byPatient.values()];
  },

  // The prescriptions of a registered patient that can still be dispensed: the medicines of consultations completed in the last 30 days, with
  // what was already dispensed. Only what dispensing needs is returned (no complaint, diagnosis or notes). Reading it is audited.
  async prescriptions(actor, patientId) {
    await requirePermission(actor, "PHARM.ADD");
    const patient = await patientRepository.getPatientById(patientId);
    if (!patient || patient.campusId !== Number(actor.activeCampusId)) throw errors.validation("Patient not found.");
    const rows = await pharmacyRepository.listPrescriptionsToDispense(actor.activeCampusId, patient.id, addDays(todayInClinic(), -PRESCRIPTION_WINDOW_DAYS));
    const byConsultation = new Map();
    for (const r of rows) {
      const group = byConsultation.get(r.consultationId) ?? { consultationId: r.consultationId, visitNo: r.visitNo, visitDate: r.visitDate, doctorName: r.doctorName, lines: [] };
      group.lines.push({
        prescriptionId: r.prescriptionId,
        itemId: r.itemId,
        medicineName: r.medicineName,
        dose: r.dose,
        frequency: r.frequency,
        duration: r.duration,
        quantity: r.quantity,
        dispensed: r.dispensed,
        remaining: remainingToDispense(r.quantity, r.dispensed),
      });
      byConsultation.set(r.consultationId, group);
    }
    const { ip } = await getRequestContext();
    await auditService.recordSafe({
      actorUserId: actor.id,
      campusId: actor.activeCampusId,
      ipAddress: ip,
      eventType: "PRESCRIPTION_READ_FOR_DISPENSE",
      entityType: "patients",
      entityId: patient.id,
      summary: `Prescriptions of patient ${patient.uhid} opened for dispensing`,
    });
    return [...byConsultation.values()];
  },

  // One sale with its lines, payments and refunds, for the sale page and the printed copy. Another campus's sale does not exist for this user.
  async get(actor, id) {
    await requirePermission(actor, "PHARM.VIEW");
    const detail = await pharmacyRepository.getSaleDetail(id);
    if (!detail || detail.campusId !== Number(actor.activeCampusId)) throw saleNotFound();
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

  // Today's sales of the campus, newest first, each with what was paid, what is left and what is still to be returned.
  async listToday(actor) {
    await requirePermission(actor, "PHARM.VIEW");
    const sales = await pharmacyRepository.listSalesOn(actor.activeCampusId, todayInClinic());
    return sales.map((s) => ({
      ...s,
      paymentStatus: paymentStatus(s),
      balance: s.status === "CANCELLED" ? "0.00" : balanceOf(s.totalAmount, s.paidAmount),
      refundDue: s.status === "CANCELLED" ? balanceOf(s.paidAmount, s.refundedAmount) : "0.00",
    }));
  },

  async create(actor, input) {
    await requirePermission(actor, "PHARM.ADD");
    const data = createSaleSchema.parse(input);
    const hasDiscount = Boolean(data.discount) || data.lines.some((l) => l.discount);
    if (hasDiscount) await requirePermission(actor, "PHARM.DISCOUNT.ADD");
    if (data.payments.length > 0) await requirePermission(actor, "PHARM.PAYMENT.ADD");

    if (data.patientId !== null) {
      const patient = await patientRepository.getPatientById(data.patientId);
      if (!patient || patient.campusId !== Number(actor.activeCampusId)) throw errors.validation("Patient not found.");
      if (!patient.isActive) throw errors.validation("This patient is inactive. Reactivate the patient first.");
    }
    if (data.consultationId !== null) {
      const consultation = await pharmacyRepository.getConsultationForDispense(data.consultationId);
      if (!consultation || consultation.campusId !== Number(actor.activeCampusId) || consultation.patientId !== data.patientId) throw errors.validation("That prescription is not this patient's.");
      if (consultation.status !== "COMPLETED") throw errors.validation("The consultation is not completed yet, so its prescription cannot be dispensed.");
    }

    try {
      return await withTransaction(async (conn) => {
        // Lock the batches first (in id order), then price from what is really there.
        const batches = await stockService.lockBatches(conn, actor, data.lines.map((l) => l.batchId));
        const prescriptions = new Map((await pharmacyRepository.lockPrescriptionsForDispense([...new Set(data.lines.map((l) => l.prescriptionId).filter((v) => v !== null))], conn)).map((p) => [p.id, p]));

        // A prescription line may only be dispensed against its own medicine, from its own consultation, and never beyond what was prescribed.
        const asked = new Map();
        for (const line of data.lines) {
          if (line.prescriptionId === null) continue;
          const rx = prescriptions.get(line.prescriptionId);
          const batch = batches.get(line.batchId);
          if (!rx || rx.campusId !== Number(actor.activeCampusId) || rx.consultationId !== data.consultationId || rx.patientId !== data.patientId) throw errors.validation("A prescription line on the sale is not this patient's prescription.");
          if (rx.itemId === null || rx.itemId !== batch.itemId) throw errors.validation(`${batch.itemName} is not the medicine that was prescribed on that line.`);
          asked.set(rx.id, (asked.get(rx.id) ?? 0) + line.quantity);
        }
        for (const [id, quantity] of asked) {
          const rx = prescriptions.get(id);
          if (rx.quantity !== null && rx.dispensed + quantity > rx.quantity) {
            throw errors.validation(`Only ${Math.max(rx.quantity - rx.dispensed, 0)} is left to dispense of a prescribed medicine.`);
          }
        }

        const priced = data.lines.map((line) => ({ batch: batches.get(line.batchId), rate: String(batches.get(line.batchId).mrp), quantity: line.quantity, discount: line.discount }));
        const worked = computeBill(priced, data.discount);
        if (worked.problems.length > 0) throw errors.validation(worked.problems[0]);
        if (paidPaise(data.payments) > toPaise(worked.total)) throw errors.validation(`The payments are more than the sale total of ${formatRupees(worked.total)}.`);

        const { formatted: saleNo } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: SERIES.SALE });
        const saleId = await pharmacyRepository.insertSale(
          {
            campusId: actor.activeCampusId,
            saleNo,
            saleType: data.consultationId !== null ? "PRESCRIPTION" : "COUNTER",
            patientId: data.patientId,
            consultationId: data.consultationId,
            customerName: data.customerName,
            customerMobile: data.customerMobile,
            saleDate: todayInClinic(),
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
          const batch = batches.get(line.batchId);
          const w = worked.lines[index];
          await pharmacyRepository.insertLine(
            {
              saleId,
              lineNo: index + 1,
              itemId: batch.itemId,
              batchId: batch.id,
              prescriptionId: line.prescriptionId,
              itemCode: batch.itemCode,
              itemName: batch.itemName,
              batchNo: batch.batchNo,
              expiryDate: batch.expiryDate,
              quantity: line.quantity,
              rate: String(batch.mrp),
              amount: w.amount,
              discountAmount: w.discount,
              discountReason: toPaise(w.discount) > 0 ? line.discountReason : null,
              netAmount: w.net,
            },
            conn,
          );
          await stockService.sell(conn, actor, { batch, quantity: line.quantity, saleId, saleNo });
        }
        // The audit row names the sale and the money, never the patient's details or the medicines.
        await audit(actor, conn, {
          eventType: "PHARMACY_SALE_CREATED",
          entityId: saleId,
          summary: `Sale ${saleNo} created`,
          newValues: {
            saleNo,
            saleType: data.consultationId !== null ? "PRESCRIPTION" : "COUNTER",
            patientId: data.patientId,
            lineCount: data.lines.length,
            grossAmount: worked.gross,
            lineDiscountTotal: worked.lineDiscountTotal,
            billDiscountAmount: worked.billDiscount,
            totalAmount: worked.total,
          },
        });
        if (hasDiscount && (toPaise(worked.lineDiscountTotal) > 0 || toPaise(worked.billDiscount) > 0)) {
          await audit(actor, conn, {
            eventType: "PHARMACY_DISCOUNT_GIVEN",
            entityId: saleId,
            summary: `Discount given on sale ${saleNo}`,
            newValues: { lineDiscountTotal: worked.lineDiscountTotal, billDiscountAmount: worked.billDiscount, billReason: data.discountReason },
          });
        }
        const payments = await takePayments(conn, actor, { id: saleId, saleNo }, data.payments);
        const paid = fromPaise(paidPaise(data.payments));
        return { id: saleId, saleNo, totalAmount: worked.total, paidAmount: paid, balance: balanceOf(worked.total, paid), payments };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("The sale could not be saved because a number is already used. Try again.");
      throw error;
    }
  },

  // More money for a sale that stands and is not fully paid. The payments may not pass the balance.
  async addPayments(actor, saleId, input) {
    await requirePermission(actor, "PHARM.PAYMENT.ADD");
    const data = addPaymentsSchema.parse(input);
    return withTransaction(async (conn) => {
      const sale = await loadLocked(actor, saleId, conn);
      if (sale.status !== "ACTIVE") throw errors.validation("Payments can only be taken for a sale that stands.");
      const balance = toPaise(sale.totalAmount) - toPaise(sale.paidAmount);
      if (balance <= 0) throw errors.validation("This sale is already paid.");
      if (paidPaise(data.payments) > balance) throw errors.validation(`The balance is only ${formatRupees(fromPaise(balance))}.`);
      const payments = await takePayments(conn, actor, sale, data.payments);
      return { billId: sale.id, payments, balance: fromPaise(balance - paidPaise(data.payments)) };
    });
  },

  // Cancels a sale that stands: the stock goes back to the batches it came from (with ledger rows), the sale gets a credit note number (REFUND
  // series) for its whole value, and money already received is returned now (needs the refund right) or left due and returned later.
  async cancel(actor, saleId, input) {
    await requirePermission(actor, "PHARM.CANCEL.ADD");
    const data = cancelSaleSchema.parse(input);
    return withTransaction(async (conn) => {
      const sale = await loadLocked(actor, saleId, conn);
      if (sale.status !== "ACTIVE") throw errors.validation("This sale is already cancelled.");
      const paid = toPaise(sale.paidAmount);
      if (data.refund && paid > 0) await requirePermission(actor, "PHARM.REFUND.ADD");

      const { formatted: creditNoteNo } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: SERIES.CREDIT_NOTE });
      if (!(await pharmacyRepository.markCancelled({ id: sale.id, userId: actor.id, reason: data.reason, creditNoteNo }, conn))) {
        throw errors.conflict("This sale was just cancelled by someone else.");
      }
      for (const line of await pharmacyRepository.listLines(sale.id, conn)) {
        await stockService.restore(conn, actor, { batchId: line.batchId, quantity: line.quantity, saleId: sale.id, saleNo: sale.saleNo });
      }
      await audit(actor, conn, {
        eventType: "PHARMACY_SALE_CANCELLED",
        entityId: sale.id,
        summary: `Sale ${sale.saleNo} cancelled, credit note ${creditNoteNo}`,
        newValues: { saleId: sale.id, creditNoteNo, reason: data.reason, creditNoteAmount: sale.totalAmount, paid: sale.paidAmount },
      });

      let refund = null;
      if (data.refund && paid > 0) {
        const amount = fromPaise(paid);
        const id = await pharmacyRepository.insertRefund({ campusId: actor.activeCampusId, saleId: sale.id, amount, mode: data.refund.mode, reference: data.refund.reference, refundedBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "PHARMACY_REFUND_GIVEN",
          entityType: "pharmacy_refunds",
          entityId: id,
          summary: `Refund given for sale ${sale.saleNo}`,
          newValues: { saleId: sale.id, creditNoteNo, mode: data.refund.mode, amount },
        });
        refund = { id, amount, mode: data.refund.mode };
      }
      return { billId: sale.id, billNo: sale.saleNo, creditNoteNo, refund, refundDue: fromPaise(paid - (refund ? paid : 0)) };
    });
  },

  // Money given back later for a cancelled sale. Part or all of what is still due; never more than was paid.
  async refund(actor, saleId, input) {
    await requirePermission(actor, "PHARM.REFUND.ADD");
    const data = refundSchema.parse(input);
    return withTransaction(async (conn) => {
      const sale = await loadLocked(actor, saleId, conn);
      if (sale.status !== "CANCELLED") throw errors.validation("Money is only returned for a cancelled sale.");
      const due = toPaise(sale.paidAmount) - toPaise(sale.refundedAmount);
      if (due <= 0) throw errors.validation("Nothing is left to return for this sale.");
      if (toPaise(data.amount) > due) throw errors.validation(`Only ${formatRupees(fromPaise(due))} is left to return.`);
      const id = await pharmacyRepository.insertRefund({ campusId: actor.activeCampusId, saleId: sale.id, amount: data.amount, mode: data.mode, reference: data.reference, refundedBy: actor.id }, conn);
      await audit(actor, conn, {
        eventType: "PHARMACY_REFUND_GIVEN",
        entityType: "pharmacy_refunds",
        entityId: id,
        summary: `Refund given for sale ${sale.saleNo}`,
        newValues: { saleId: sale.id, creditNoteNo: sale.creditNoteNo, mode: data.mode, amount: data.amount },
      });
      return { billId: sale.id, refundId: id, refundDue: fromPaise(due - toPaise(data.amount)) };
    });
  },
};
