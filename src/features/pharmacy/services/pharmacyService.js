import "server-only";
import { db } from "@/lib/db/mysql";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, asStockBusy, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { numberingService } from "@/features/numbering-series/services/numberingService";
import * as patientRepository from "@/features/patient/repositories/patientRepository";
import * as stockRepository from "@/features/inventory/repositories/stockRepository";
import { addDays, expiryState } from "@/features/inventory/rules/stock-rules";
import { stockService } from "@/features/inventory/services/stockService";
import { storeMapService } from "@/features/store-map/services/storeMapService";
import { balanceOf, computeBill, fromPaise, paymentStatus, toPaise } from "@/features/billing/rules/bill-rules";
import * as pharmacyRepository from "@/features/pharmacy/repositories/pharmacyRepository";
import * as saleReturnRepository from "@/features/pharmacy/repositories/pharmacySaleReturnRepository";
import { refundDue } from "@/features/pharmacy/rules/sale-return-rules";
import { PRESCRIPTION_WINDOW_DAYS, computeSaleTax, remainingToDispense } from "@/features/pharmacy/rules/pharmacy-rules";
import { addPaymentsSchema, cancelSaleSchema, createSaleSchema, refundSchema, searchCollectionsSchema, searchSalesSchema } from "@/features/pharmacy/validations/pharmacy-validation";

// The one owner of pharmacy sales, their lines, payments and refunds. Stock is taken from the batch and put back ONLY through stockService,
// with a ledger row, in the sale's own transaction. Order inside every write: permission -> validate -> business rules -> one transaction
// (numbers + rows + stock + audit). The server prices every line itself: the rate is the batch's MRP, never a value sent by the screen.
// Nothing is edited or deleted: a payment, a refund and a cancellation are new rows, and a cancelled sale stays on the record.

const SERIES = { SALE: "PHARMACY_SALE", RECEIPT: "PAYMENT", CREDIT_NOTE: "REFUND" };
const saleNotFound = () => new AppError("Sale not found.", { code: "SALE_NOT_FOUND", status: 404 });
const saleHasReturns = () => new AppError("This sale has returns. Return the rest instead.", { code: "SALE_HAS_RETURNS", status: 409 });

// Cancel and edit are closed once a sale has any return (a later slice may lift it): the caller holds the sale's lock, so no return can slip in.
async function refuseWhenReturned(conn, saleId) {
  if ((await saleReturnRepository.countReturnsForSale(conn, saleId)) > 0) throw saleHasReturns();
}

// What a sale is worth after its returns: the total less the EXACT credit (sum of the return LINE totals, Ruling 3), never below zero. Balance and
// payment status are worked out on this, so a patient is never asked to pay for goods that came back. (bill-rules is shared with billing and stays
// as it is: the effective total is passed in.)
const effectiveTotal = (total, credited) => fromPaise(Math.max(toPaise(total) - toPaise(credited ?? "0.00"), 0));

// One row of a sales list with its money worked out. A cancelled sale owes all it received and has not given back; a standing sale owes what its
// returns credited beyond the unpaid part (refundDue rule, Ruling 3: returnsCredited is the EXACT sum of the credit notes' line totals).
// hasReturns closes cancel and edit on the row (the service refuses them too: SALE_HAS_RETURNS).
function listRow(s) {
  const cancelled = s.status === "CANCELLED";
  return {
    ...s,
    paymentStatus: paymentStatus({ ...s, totalAmount: effectiveTotal(s.totalAmount, s.returnsCredited) }),
    balance: cancelled ? "0.00" : balanceOf(effectiveTotal(s.totalAmount, s.returnsCredited), s.paidAmount),
    hasReturns: s.returnCount > 0,
    refundDue: cancelled ? balanceOf(s.paidAmount, s.refundedAmount) : refundDue({ paid: s.paidAmount, total: s.totalAmount, returnsCredited: s.returnsCredited ?? "0.00", refunded: s.refundedAmount }),
  };
}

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

// Cancels a standing sale inside the caller's transaction: the stock goes back to its batches (with ledger rows) and the sale gets a credit note
// (the REFUND series). Used by cancel() and by the edit of a sale.
async function markSaleCancelled(actor, conn, sale, reason) {
  const { formatted: creditNoteNo } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: SERIES.CREDIT_NOTE });
  if (!(await pharmacyRepository.markCancelled({ id: sale.id, userId: actor.id, reason, creditNoteNo }, conn))) {
    throw errors.conflict("This sale was just cancelled by someone else.");
  }
  // Batch id ascending (the global lock order of stock changes), whatever order the lines were sold in.
  const lines = [...(await pharmacyRepository.listLines(sale.id, conn))].sort((a, b) => a.batchId - b.batchId);
  for (const line of lines) {
    await stockService.restore(conn, actor, { batchId: line.batchId, departmentId: sale.departmentId, quantity: line.quantity, saleId: sale.id, saleNo: sale.saleNo });
  }
  await audit(actor, conn, {
    eventType: "PHARMACY_SALE_CANCELLED",
    entityId: sale.id,
    summary: `Sale ${sale.saleNo} cancelled, credit note ${creditNoteNo}`,
    newValues: { saleId: sale.id, creditNoteNo, reason, creditNoteAmount: sale.totalAmount, paid: sale.paidAmount },
  });
  return creditNoteNo;
}

export const pharmacyService = {
  // What the sale screen needs: the medicines that can be sold today from the pharmacy's store (stock on hand there, batches that have not
  // expired) with each batch's number, expiry, quantity and MRP, and what this user may do on a sale (discount, take payment).
  async formOptions(actor) {
    await requirePermission(actor, "PHARM.ADD");
    const today = todayInClinic();
    // A read outside any transaction: `undefined` lets the store map read on the pool.
    const departmentId = await storeMapService.resolveDepartment(undefined, actor, "PHARMACY");
    const batches = await stockRepository.listStockedBatches(actor.activeCampusId, { departmentId });
    const items = new Map();
    for (const b of batches) {
      const state = expiryState(b.expiryDate, today);
      if (state === "EXPIRED") continue;
      const entry = items.get(b.itemId) ?? { id: b.itemId, code: b.itemCode, name: b.itemName, unit: b.unit, batches: [] };
      entry.batches.push({ id: b.id, batchNo: b.batchNo, expiryDate: b.expiryDate, qtyOnHand: b.qtyOnHand, mrp: b.mrp, gstRate: b.gstRate, nearExpiry: state === "NEAR" });
      items.set(b.itemId, entry);
    }
    return {
      today,
      pending: hasPermission(actor, "PHARM.PENDING.VIEW") ? await pharmacyService.pendingPrescriptions(actor) : [],
      canPrint: hasPermission(actor, "PHARM.PRINT"),
      items: [...items.values()].sort((a, b) => a.name.localeCompare(b.name)),
      canDiscount: hasPermission(actor, "PHARM.DISCOUNT.ADD"),
      canTakePayments: hasPermission(actor, "PHARM.PAYMENT.ADD"),
      canEditSales: hasPermission(actor, "PHARM.CANCEL.ADD") && hasPermission(actor, "PHARM.VIEW"),
    };
  },

  // The medicines doctors prescribed (consultations completed in the last 30 days) that are not fully dispensed yet, one block per patient, for the
  // pending list of the counter. Only what the counter needs (patient, visit, medicine, quantities). Reading it is audited.
  async pendingPrescriptions(actor) {
    await requirePermission(actor, "PHARM.ADD");
    await requirePermission(actor, "PHARM.PENDING.VIEW");
    const rows = await pharmacyRepository.listPendingPrescriptions(actor.activeCampusId, addDays(todayInClinic(), -PRESCRIPTION_WINDOW_DAYS));
    const byConsultation = new Map();
    for (const r of rows) {
      const group = byConsultation.get(r.consultationId) ?? { consultationId: r.consultationId, patientId: r.patientId, visitId: r.visitId, uhid: r.uhid, patientName: r.patientName, visitDate: r.visitDate, doctorName: r.doctorName, visitNo: r.visitNo, lines: [] };
      group.lines.push({ prescriptionId: r.prescriptionId, itemId: r.itemId, medicineName: r.medicineName, remaining: remainingToDispense(r.quantity, r.dispensed), quantity: r.quantity });
      byConsultation.set(r.consultationId, group);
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
    return [...byConsultation.values()];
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
    // Returns (credit notes) of the sale: the count, and the EXACT sum of their line totals (never the rupee-rounded document totals).
    const [returnCount, returnsCredited] = await Promise.all([saleReturnRepository.countReturnsForSale(db, detail.id), saleReturnRepository.sumReturnsCreditedForSale(db, detail.id)]);
    return {
      ...detail,
      paidAmount: fromPaise(paid),
      refundedAmount: fromPaise(refunded),
      returnCount,
      returnsCredited,
      balance: cancelled ? "0.00" : balanceOf(effectiveTotal(detail.totalAmount, returnsCredited), fromPaise(paid)),
      // A cancelled sale (it has no returns: they block the cancel) owes all it received and has not given back; a standing sale owes what
      // the returns credited beyond the unpaid part of the sale (refundDue rule, Ruling 3).
      refundDue: cancelled ? fromPaise(Math.max(paid - refunded, 0)) : refundDue({ paid: fromPaise(paid), total: detail.totalAmount, returnsCredited, refunded: fromPaise(refunded) }),
    };
  },

  // Today's sales of the campus, newest first, each with what was paid, what is left and what is still to be returned.
  async listToday(actor) {
    await requirePermission(actor, "PHARM.VIEW");
    const sales = await pharmacyRepository.listSalesOn(actor.activeCampusId, todayInClinic());
    return sales.map(listRow);
  },

  // Saved sales of a date range with search and a status filter, one page at a time (the range is at most 92 days).
  async search(actor, input) {
    await requirePermission(actor, "PHARM.VIEW");
    const f = searchSalesSchema.parse(input ?? {});
    const result = await pharmacyRepository.searchSales({ campusId: actor.activeCampusId, ...f });
    return {
      ...result,
      page: f.page,
      rows: result.rows.map(listRow),
    };
  },

  // The collections page: sales with money still to COLLECT or to PAY OUT, by a sale-date range, with search, one page at a time (the range is at
  // most 92 days). Collecting and paying out themselves are the existing addPayments and refund (their own rights).
  async collections(actor, input) {
    await requirePermission(actor, "PHARM.VIEW");
    const f = searchCollectionsSchema.parse(input ?? {});
    const result = await pharmacyRepository.searchCollections({ campusId: actor.activeCampusId, ...f });
    return { ...result, page: f.page, rows: result.rows.map(listRow) };
  },

  // A sale loaded back into the sale screen to be edited: only a standing sale with no payment on it, by a user who may also cancel it.
  // Discounts come back as rupee amounts (the type typed on the day is not kept). The stock of the old sale is put back when the edit is saved.
  async getForEdit(actor, id) {
    await requirePermission(actor, "PHARM.ADD");
    await requirePermission(actor, "PHARM.CANCEL.ADD");
    const sale = await this.get(actor, id);
    if (sale.status !== "ACTIVE") throw errors.validation("A cancelled sale cannot be edited.");
    if (sale.returnCount > 0) throw saleHasReturns();
    if (toPaise(sale.paidAmount) > 0) throw errors.validation("A sale with payments cannot be edited. Cancel it with a refund, then make a new sale.");
    return {
      id: sale.id,
      saleNo: sale.saleNo,
      consultationId: sale.consultationId,
      patient: sale.patient ? { id: sale.patient.id, uhid: sale.patient.uhid, fullName: sale.patient.name, mobileNo: sale.patient.mobile ?? "" } : null,
      customer: sale.patient ? null : { name: sale.customerName ?? "", mobile: sale.customerMobile ?? "", age: sale.customerAge == null ? "" : String(sale.customerAge), sex: sale.customerSex ?? "" },
      lines: sale.lines.map((l) => ({
        itemId: l.itemId,
        batchId: l.batchId,
        quantity: l.quantity,
        prescriptionId: l.prescriptionId,
        // What the screen needs to show the line even when the batch has sold out since (it is stock again once the edit is saved).
        item: { id: l.itemId, code: l.code, name: l.name, unit: "" },
        batch: { id: l.batchId, batchNo: l.batchNo, expiryDate: l.expiryDate, mrp: l.rate, gstRate: l.gstRate },
        discount: toPaise(l.discountAmount) > 0 ? { type: "AMOUNT", value: l.discountAmount } : null,
        discountReason: toPaise(l.discountAmount) > 0 ? l.discountReason : null,
      })),
      billDiscount: toPaise(sale.billDiscountAmount) > 0 ? { type: "AMOUNT", value: sale.billDiscountAmount, reason: sale.billDiscountReason ?? "" } : null,
    };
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
        // An edited sale: its row is locked FIRST, before any plain read on this connection (a plain read fixes the REPEATABLE READ snapshot, and
        // a return committed while this edit waited for the lock would then be missed).
        let old = null;
        if (data.replacesSaleId) {
          await requirePermission(actor, "PHARM.CANCEL.ADD");
          old = await loadLocked(actor, data.replacesSaleId, conn);
        }
        // The store the sale draws from (the requested one when it is mapped to the pharmacy, else the default); none mapped = 409, nothing written.
        const departmentId = await storeMapService.resolveDepartment(conn, actor, "PHARMACY", data.departmentId);
        // An edited sale: the old one is cancelled first (its stock goes back, its credit note is issued) and the new one takes its place.
        let replaced = null;
        if (old) {
          if (old.status !== "ACTIVE") throw errors.validation("This sale is already cancelled.");
          await refuseWhenReturned(conn, old.id);
          if (toPaise(old.paidAmount) > 0) throw errors.validation("A sale with payments cannot be edited. Cancel it with a refund, then make a new sale.");
          const creditNoteNo = await markSaleCancelled(actor, conn, old, "Edited: replaced by a new sale");
          replaced = { saleNo: old.saleNo, creditNoteNo };
        }
        // Lock the batches first (in id order), then price from what is really there.
        const batches = await stockService.lockBatches(conn, actor, data.lines.map((l) => l.batchId), departmentId);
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
        // GST: the rate is the batch's (from its goods receipt), added on top of the discounted amount and split into CGST and SGST.
        const tax = computeSaleTax(worked, data.lines.map((l) => batches.get(l.batchId).gstRate));
        if (paidPaise(data.payments) > toPaise(tax.payable)) throw errors.validation(`The payments are more than the sale total of ${formatRupees(tax.payable)}.`);

        const { formatted: saleNo } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: SERIES.SALE });
        const saleId = await pharmacyRepository.insertSale(
          {
            campusId: actor.activeCampusId,
            departmentId,
            saleNo,
            saleType: data.consultationId !== null ? "PRESCRIPTION" : "COUNTER",
            patientId: data.patientId,
            consultationId: data.consultationId,
            customerName: data.customerName,
            customerMobile: data.customerMobile,
            customerAge: data.customerAge,
            customerSex: data.customerSex,
            saleDate: todayInClinic(),
            grossAmount: worked.gross,
            lineDiscountTotal: worked.lineDiscountTotal,
            billDiscountAmount: worked.billDiscount,
            billDiscountReason: data.discountReason,
            cgstTotal: tax.cgstTotal,
            sgstTotal: tax.sgstTotal,
            totalAmount: tax.payable,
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
              gstRate: batch.gstRate,
              taxableAmount: tax.lines[index].taxable,
              cgstAmount: tax.lines[index].cgst,
              sgstAmount: tax.lines[index].sgst,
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
            cgstTotal: tax.cgstTotal,
            sgstTotal: tax.sgstTotal,
            replacesSaleNo: replaced?.saleNo ?? null,
            totalAmount: tax.payable,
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
        return { id: saleId, saleNo, totalAmount: tax.payable, paidAmount: paid, balance: balanceOf(tax.payable, paid), payments, replaced };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("The sale could not be saved because a number is already used. Try again.");
      throw asStockBusy(error);
    }
  },

  // More money for a sale that stands and is not fully paid. The payments may not pass the balance.
  async addPayments(actor, saleId, input) {
    await requirePermission(actor, "PHARM.PAYMENT.ADD");
    const data = addPaymentsSchema.parse(input);
    return withTransaction(async (conn) => {
      const sale = await loadLocked(actor, saleId, conn);
      if (sale.status !== "ACTIVE") throw errors.validation("Payments can only be taken for a sale that stands.");
      // Net of the sale's returns (read under the sale lock): nothing is owed for goods that came back.
      const credited = await saleReturnRepository.sumReturnsCreditedForSale(conn, sale.id);
      const balance = toPaise(effectiveTotal(sale.totalAmount, credited)) - toPaise(sale.paidAmount);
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
      await refuseWhenReturned(conn, sale.id);
      const paid = toPaise(sale.paidAmount);
      if (data.refund && paid > 0) await requirePermission(actor, "PHARM.REFUND.ADD");

      const creditNoteNo = await markSaleCancelled(actor, conn, sale, data.reason);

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
    }).catch((error) => {
      throw asStockBusy(error);
    });
  },

  // Money given back later: for a cancelled sale (all that was paid and not yet returned) or for a standing sale whose returns credited more than
  // its unpaid part (refundDue). Part or all of what is still due; never more than was paid.
  async refund(actor, saleId, input) {
    await requirePermission(actor, "PHARM.REFUND.ADD");
    const data = refundSchema.parse(input);
    return withTransaction(async (conn) => {
      const sale = await loadLocked(actor, saleId, conn);
      const hasReturns = (await saleReturnRepository.countReturnsForSale(conn, sale.id)) > 0;
      if (sale.status !== "CANCELLED" && !hasReturns) throw errors.validation("Money is only returned for a cancelled sale or a sale that has returns.");
      const due =
        sale.status === "CANCELLED"
          ? toPaise(sale.paidAmount) - toPaise(sale.refundedAmount)
          : toPaise(refundDue({ paid: sale.paidAmount, total: sale.totalAmount, returnsCredited: await saleReturnRepository.sumReturnsCreditedForSale(conn, sale.id), refunded: sale.refundedAmount }));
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
