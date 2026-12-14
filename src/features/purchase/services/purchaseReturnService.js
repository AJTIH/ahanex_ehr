import "server-only";
import { requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, asStockBusy, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { numberingService } from "@/features/numbering-series/services/numberingService";
import { addDays } from "@/features/inventory/rules/stock-rules";
import { stockService } from "@/features/inventory/services/stockService";
import * as purchaseOrderRepository from "@/features/purchase/repositories/purchaseOrderRepository";
import * as goodsReceiptRepository from "@/features/purchase/repositories/goodsReceiptRepository";
import * as purchaseReturnRepository from "@/features/purchase/repositories/purchaseReturnRepository";
import { creditUnits, returnLineFigures, returnTotals, returnableQuantity } from "@/features/purchase/rules/return-rules";
import { PAGE_SIZE } from "@/features/purchase/constants/purchase-constants";
import { returnFilterSchema, saveReturnSchema } from "@/features/purchase/validations/purchase-validation";

// The one owner of purchase_returns and their lines (debit notes): stock sent back to the supplier against a goods receipt, GST reversed. A
// return is posted in one step and never edited or deleted (a mistake is corrected with a new document). The store the stock leaves and the
// supplier are the receipt's own, never taken from the form.
//
// Order inside the write (ledger Ruling 2, binding): permission -> validate -> one transaction:
//   (1) the request key (plain read: a replay returns the return already made, nothing is written)
//   (2) the receipt, of this campus (else 404)
//   (3) the receipt's row locked (lockReceipt: the per-receipt mutex, a primary-key record lock with no gap lock, so two returns of the same
//       receipt wait for each other here), then its lines read plainly in line order (they are immutable)
//   (4) the form's lines checked: each a line of THIS receipt, none twice
//   (5) the batches and the receipt store's rows of them, locked (stockService.lockStoreBatches: batch id ascending)
//   (6) the DEBIT_NOTE number (one row lock per campus)
//   (7) what earlier returns already took from each line (a FOR SHARE read, AFTER the number so two returns never hold its gap locks at once)
//   (8) the rules: returnable quantity, credit units, the line figures (return-rules), the header totals
//   (9) header + lines  (10) stock out per line, batch id ascending (stockService.returnToSupplier, with the ledger row)  (11) audit.

const DUPLICATE = "This return was just saved by someone else, or a number was just used. Check the returns list.";
// How far back the return screen's receipt picker looks (bounded: the repository also caps the rows).
const PICKER_DAYS = 365;

const notFound = () => new AppError("Purchase return not found.", { code: "PURCHASE_RETURN_NOT_FOUND", status: 404 });
const receiptNotFound = () => new AppError("Goods receipt not found.", { code: "GOODS_RECEIPT_NOT_FOUND", status: 404 });
const positiveId = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "purchase_returns", ...entry }, conn);
}

// What a repeated request key gets back: the return it already made (nothing is written again).
const replayOf = (r) => ({ id: r.id, returnNo: r.returnNo, totalAmount: r.totalAmount, lineCount: r.lineCount, replay: true });

// return-rules' `creditedBefore` from the repository's sums of earlier return lines.
const creditedBeforeOf = (sums) => ({ creditQuantity: sums.creditQuantity, taxable: sums.taxable, cgst: sums.cgst, sgst: sums.sgst, igst: sums.igst });

// One line's credit worked out by the rules. A rule that throws (earlier returns of the line that do not match it) is a refusal naming the
// item, never a 500 and never posted.
function figuresOf(receiptLine, creditedBefore, units) {
  try {
    return returnLineFigures({ receiptLine, creditedBefore, creditUnits: units });
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw errors.validation(`${receiptLine.itemName}, batch ${receiptLine.batchNo}: ${error.message}`);
  }
}

async function saveIn(conn, actor, data, today) {
  const campusId = Number(actor.activeCampusId);

  // (1) A repeated request key: the return already made.
  const existing = await purchaseReturnRepository.findReturnByRequestId(campusId, data.requestId, conn);
  if (existing) return replayOf(existing);

  // (2) The receipt, of this campus. Its store and supplier are the return's.
  const receipt = await purchaseReturnRepository.getReceiptForReturn(data.receiptId, campusId, conn);
  if (!receipt) throw receiptNotFound();
  if (data.returnDate < receipt.receiptDate) throw errors.validation("The return date cannot be before the goods were received.");
  if (data.returnDate > today) throw errors.validation("The return date cannot be in the future.");

  // (3) The receipt locked (the mutex of its returns), then its lines.
  await purchaseReturnRepository.lockReceipt(receipt.id, conn);
  const receiptLines = await purchaseReturnRepository.getReceiptLinesForReturn(receipt.id, conn);
  const byId = new Map(receiptLines.map((l) => [l.id, l]));

  // (4) Every line of the form is a line of this receipt, named once (one line per receipt line, so one line per batch).
  const seenLines = new Set();
  const seenBatches = new Set();
  const chosen = data.lines.map((line, index) => {
    const receiptLine = byId.get(line.receiptLineId);
    if (!receiptLine) throw errors.validation("A line on the return is not a line of this goods receipt.");
    if (seenLines.has(receiptLine.id) || seenBatches.has(receiptLine.batchId)) {
      throw errors.validation(`${receiptLine.itemName}, batch ${receiptLine.batchNo} is on the return twice. Add the quantities together.`);
    }
    seenLines.add(receiptLine.id);
    seenBatches.add(receiptLine.batchId);
    return { lineNo: index + 1, receiptLine, quantity: line.quantity };
  });

  // (5) The batches and the receipt store's rows of them, locked (batch id ascending).
  const departmentId = receipt.departmentId;
  const locked = await stockService.lockStoreBatches(
    conn,
    actor,
    chosen.map((c) => ({ batchId: c.receiptLine.batchId, departmentId })),
  );

  // (6) The debit note number, BEFORE the FOR SHARE read below (Ruling 2).
  const { formatted: returnNo } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: "DEBIT_NOTE" });

  // (7) What earlier returns took from each line (a locking read: it sees a return committed while this one waited).
  const credited = await purchaseReturnRepository.sumCreditedByReceiptLine(
    chosen.map((c) => c.receiptLine.id),
    conn,
  );

  // (8) The rules.
  const lines = chosen.map((c) => {
    const rl = c.receiptLine;
    const before = credited.get(rl.id);
    const batch = locked.get(`${rl.batchId}:${departmentId}`);
    const returnable = returnableQuantity({ received: rl.quantity + rl.freeQuantity, freeQuantity: rl.freeQuantity, returned: before.returnedQuantity, onHand: batch.qtyOnHand });
    if (c.quantity > returnable) {
      throw errors.validation(`${rl.itemName}, batch ${rl.batchNo}: only ${returnable} ${rl.unit} still to return (${c.quantity} entered).`);
    }
    const units = creditUnits({ billedQuantity: rl.quantity, freeQuantity: rl.freeQuantity, returnedBefore: before.returnedQuantity, quantity: c.quantity });
    const figures = figuresOf(rl, creditedBeforeOf(before), units);
    return { ...c, batch, creditQuantity: units, figures };
  });
  const totals = returnTotals(lines.map((l) => l.figures));

  // (9) Header and lines.
  const returnId = await purchaseReturnRepository.insertReturn(
    {
      campusId: actor.activeCampusId,
      returnNo,
      receiptId: receipt.id,
      supplierId: receipt.supplierId,
      departmentId,
      returnDate: data.returnDate,
      supplierCreditNoteNo: data.supplierCreditNoteNo ?? null,
      reason: data.reason,
      discountTotal: "0.00",
      taxableTotal: totals.taxableTotal,
      cgstTotal: totals.cgstTotal,
      sgstTotal: totals.sgstTotal,
      igstTotal: totals.igstTotal,
      roundOff: totals.roundOff,
      totalAmount: totals.totalAmount,
      requestId: data.requestId,
      createdBy: actor.id,
    },
    conn,
  );
  for (const l of lines) {
    await purchaseReturnRepository.insertReturnLine(
      {
        returnId,
        lineNo: l.lineNo,
        receiptLineId: l.receiptLine.id,
        itemId: l.receiptLine.itemId,
        batchId: l.receiptLine.batchId,
        quantity: l.quantity,
        creditQuantity: l.creditQuantity,
        unitCost: l.receiptLine.unitCost,
        gstRate: l.receiptLine.gstRate,
        taxableAmount: l.figures.taxableAmount,
        cgstAmount: l.figures.cgstAmount,
        sgstAmount: l.figures.sgstAmount,
        igstAmount: l.figures.igstAmount,
        lineTotal: l.figures.lineTotal,
      },
      conn,
    );
  }

  // (10) Stock out of the receipt's store, batch id ascending (the order the batches were locked in), with the ledger rows.
  for (const l of [...lines].sort((a, b) => a.receiptLine.batchId - b.receiptLine.batchId)) {
    await stockService.returnToSupplier(conn, actor, { batch: l.batch, departmentId, quantity: l.quantity, returnId, returnNo });
  }

  // (11) Audit: ids and totals only.
  await audit(actor, conn, {
    eventType: "PURCHASE_RETURN_SAVED",
    entityId: returnId,
    summary: `Stock returned to supplier: ${returnNo} against ${receipt.receiptNo} (${receipt.supplierCode})`,
    newValues: {
      returnNo,
      receiptId: receipt.id,
      supplierId: receipt.supplierId,
      departmentId,
      returnDate: data.returnDate,
      lineCount: lines.length,
      taxableTotal: totals.taxableTotal,
      totalAmount: totals.totalAmount,
    },
  });
  return { id: returnId, returnNo, totalAmount: totals.totalAmount, lineCount: lines.length };
}

export const purchaseReturnService = {
  // What the return screen needs first: today and the recent goods receipts to pick from (last PICKER_DAYS days, bounded).
  async formOptions(actor) {
    await requirePermission(actor, "PUR.RETURN.ADD");
    const today = todayInClinic();
    const receipts = await purchaseReturnRepository.listReturnableReceipts(actor.activeCampusId, { from: addDays(today, -PICKER_DAYS), to: today });
    return { today, receipts };
  },

  // A goods receipt to return against, with per line: received (billed + free), already returned, what the receipt's store holds of the batch,
  // what can be returned now, the rate, GST and the line's figures, and the credit taken so far (so the screen works out the credit with the
  // same rules as the server). Read only, no locks: the save checks everything again under lock.
  async receiptForReturn(actor, receiptId) {
    await requirePermission(actor, "PUR.RETURN.ADD");
    const id = positiveId(receiptId);
    if (!id) throw receiptNotFound();
    const campusId = Number(actor.activeCampusId);
    const receipt = await purchaseReturnRepository.getReceiptForReturn(id, campusId);
    if (!receipt) throw receiptNotFound();
    const lines = await goodsReceiptRepository.listReceiptLines(receipt.id);
    const [returned, held] = await Promise.all([
      purchaseReturnRepository.sumReturnedForView(lines.map((l) => l.id)),
      purchaseReturnRepository.storeQuantities(campusId, receipt.departmentId, lines.map((l) => l.batchId)),
    ]);
    return {
      receipt,
      lines: lines.map((l) => {
        const sums = returned.get(l.id);
        const received = l.quantity + l.freeQuantity;
        const onHand = held.get(l.batchId) ?? 0;
        return {
          receiptLineId: l.id,
          lineNo: l.lineNo,
          itemId: l.itemId,
          itemCode: l.itemCode,
          itemName: l.itemName,
          unit: l.unit,
          hsnCode: l.hsnCode,
          batchId: l.batchId,
          batchNo: l.batchNo,
          expiryDate: l.expiryDate,
          quantity: l.quantity,
          freeQuantity: l.freeQuantity,
          received,
          returned: sums.returnedQuantity,
          onHand,
          returnable: returnableQuantity({ received, freeQuantity: l.freeQuantity, returned: sums.returnedQuantity, onHand }),
          unitCost: l.unitCost,
          gstRate: l.gstRate,
          taxableAmount: l.taxableAmount,
          cgstAmount: l.cgstAmount,
          sgstAmount: l.sgstAmount,
          igstAmount: l.igstAmount,
          lineTotal: l.lineTotal,
          creditedBefore: creditedBeforeOf(sums),
        };
      }),
    };
  },

  // Send stock back to the supplier against a goods receipt. A repeated request key returns the return already made.
  async save(actor, input) {
    await requirePermission(actor, "PUR.RETURN.ADD");
    const data = saveReturnSchema.parse(input);
    const today = todayInClinic();
    const campusId = Number(actor.activeCampusId);
    try {
      return await withTransaction((conn) => saveIn(conn, actor, data, today));
    } catch (error) {
      // A double submit: the second waited on the receipt lock while the first committed, then (its snapshot fixed by the plain request-key
      // lookup) found the quantity already returned and refused. The request key read again here, outside the rolled-back transaction, sees the
      // committed return: report it as the replay it is. (No locking read of the key inside: FOR SHARE on a missing unique key takes a gap lock.)
      if (error instanceof AppError && (error.status === 400 || error.status === 409)) {
        const again = await purchaseReturnRepository.findReturnByRequestId(campusId, data.requestId);
        if (again) return replayOf(again);
        throw error;
      }
      if (isDuplicateEntryError(error)) {
        // Two clicks racing: the other one wrote first (the transaction above rolled back), so this one reports that return.
        const again = await purchaseReturnRepository.findReturnByRequestId(campusId, data.requestId);
        if (again) return replayOf(again);
        throw errors.conflict(DUPLICATE);
      }
      throw asStockBusy(error);
    }
  },

  // A page of returns: a date range (default the last 30 days) and optional supplier and return / credit note number.
  async listRecent(actor, filter = {}) {
    await requirePermission(actor, "PUR.RETURN.VIEW");
    const f = returnFilterSchema.parse(filter ?? {});
    const to = f.to ?? todayInClinic();
    const from = f.from ?? addDays(to, -30);
    if (from > to) throw errors.validation("The start date is after the end date.");
    const { rows, total } = await purchaseReturnRepository.listReturns(actor.activeCampusId, {
      from,
      to,
      supplierId: f.supplierId,
      q: f.q,
      limit: PAGE_SIZE,
      offset: (f.page - 1) * PAGE_SIZE,
    });
    return { rows, total, page: f.page, pageSize: PAGE_SIZE, from, to };
  },

  async get(actor, id) {
    await requirePermission(actor, "PUR.RETURN.VIEW");
    const returnId = positiveId(id);
    if (!returnId) throw notFound();
    const purchaseReturn = await purchaseReturnRepository.getReturn(returnId, Number(actor.activeCampusId));
    if (!purchaseReturn || purchaseReturn.campusId !== Number(actor.activeCampusId)) throw notFound();
    const lines = await purchaseReturnRepository.listReturnLines(purchaseReturn.id);
    return { purchaseReturn, lines };
  },

  // What the debit note print shows: the return, both GSTINs, the lines with their tax, the totals and the reason. The print is audited.
  async document(actor, id) {
    await requirePermission(actor, "PUR.RETURN.PRINT");
    const returnId = positiveId(id);
    if (!returnId) throw notFound();
    const purchaseReturn = await purchaseReturnRepository.getReturn(returnId, Number(actor.activeCampusId));
    if (!purchaseReturn || purchaseReturn.campusId !== Number(actor.activeCampusId)) throw notFound();
    const [lines, campus] = await Promise.all([purchaseReturnRepository.listReturnLines(purchaseReturn.id), purchaseOrderRepository.getCampusTax(actor.activeCampusId)]);
    await withTransaction((conn) =>
      audit(actor, conn, {
        eventType: "PURCHASE_RETURN_PRINTED",
        entityId: purchaseReturn.id,
        summary: `Debit note ${purchaseReturn.returnNo} printed`,
        newValues: { returnNo: purchaseReturn.returnNo },
      }),
    );
    return {
      purchaseReturn,
      lines,
      clinic: { name: campus?.name ?? null, gstin: campus?.gstin ?? null, stateCode: campus?.stateCode ?? null },
      supplier: { name: purchaseReturn.supplierName, code: purchaseReturn.supplierCode, gstin: purchaseReturn.supplierGstin, stateCode: purchaseReturn.supplierStateCode },
      tax: { supplyType: purchaseReturn.supplyType, cgst: purchaseReturn.cgstTotal, sgst: purchaseReturn.sgstTotal, igst: purchaseReturn.igstTotal },
      totals: { taxable: purchaseReturn.taxableTotal, roundOff: purchaseReturn.roundOff, total: purchaseReturn.totalAmount },
    };
  },
};
