import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { db } from "@/lib/db/mysql";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, asStockBusy, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { numberingService } from "@/features/numbering-series/services/numberingService";
import { addDays, fromPaise, toPaise } from "@/features/inventory/rules/stock-rules";
import { stockService } from "@/features/inventory/services/stockService";
import * as purchaseOrderRepository from "@/features/purchase/repositories/purchaseOrderRepository";
import * as saleReturnRepository from "@/features/pharmacy/repositories/pharmacySaleReturnRepository";
import { PAGE_SIZE, REFUND_ADD_RIGHT, RETURN_RIGHTS } from "@/features/pharmacy/constants/pharmacy-constants";
import { refundDue, returnLineFigures, returnTotals, returnableQuantity, saleIsReturnable } from "@/features/pharmacy/rules/sale-return-rules";
import { saleReturnFilterSchema, saveSaleReturnSchema } from "@/features/pharmacy/validations/pharmacy-return-validation";

// The one owner of pharmacy_sale_returns and their lines (credit notes): medicine brought back against a sale, GST reversed, the stock put back
// into the SALE's own store. A return is posted in one step and never edited or deleted (a mistake is corrected with a new document). Cancel
// and edit of a sale are closed once it has a return (pharmacyService), so the stock maths never meets a cancelled-after-return sale.
//
// Order inside the write (Slice 3 Ruling 2 adapted; binding): permission(s) -> validate -> one transaction:
//   (1) the sale's row locked (lockSale: the per-sale mutex, a primary-key record lock with no gap lock; it also makes the sale's status,
//       payments and refunds read below current: a locking read does not fix the transaction's snapshot, the plain reads after it do)
//   (2) the request key (plain read: a replay returns the credit note already made, nothing is written)
//   (3) the sale (campus, ACTIVE, dates) and its lines (immutable, plain)  (4) the form's lines checked: each a line of THIS sale, none twice
//   (5) the batches and the sale store's rows of them, locked (stockService.lockStoreBatches: batch id ascending, then department id ascending)
//   (6) the SALE_CREDIT_NOTE number (one row lock per campus)
//   (7) what earlier returns already took from each line (FOR SHARE, AFTER the number: two returns never hold its gap locks at once)
//   (8) the rules: returnable quantity, cumulative line figures, the header totals  (9) header + lines
//   (10) stock back into the sale's store, batch id ascending (stockService.restore, with the ledger row)
//   (11) refund now (optional): min(credit note face value, what the sale owes, counting the EXACT credit of every return)  (12) audit.

const DUPLICATE = "This return was just saved by someone else, or a number was just used. Check the returns list.";
// How far back the return screen's sale picker looks (bounded: the repository also caps the rows).
const PICKER_DAYS = 365;
const CREDIT_NOTE_SERIES = "SALE_CREDIT_NOTE";
// The longest date range of the returns list (as wide as the picker's look-back: a year and a leap day).
const MAX_RANGE_DAYS = 366;
const NOT_RETURNABLE = "This sale was made before GST with a whole-sale discount and cannot be returned here. Cancel it or ask an administrator.";
const notReturnable = () => new AppError(NOT_RETURNABLE, { code: "SALE_NOT_RETURNABLE", status: 409 });

const notFound = () => new AppError("Sale return not found.", { code: "SALE_RETURN_NOT_FOUND", status: 404 });
const saleNotFound = () => new AppError("Sale not found.", { code: "SALE_NOT_FOUND", status: 404 });
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
const positiveId = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "pharmacy_sale_returns", ...entry }, conn);
}

// What a repeated request key gets back: the credit note it already made (nothing is written again). The money it gave back at once is read from
// the return's own refund rows (refundedAmount), so a replayed refund-now save still says what was refunded (the mode is not known here).
const replayOf = (r) => ({
  id: r.id,
  returnNo: r.returnNo,
  totalAmount: r.totalAmount,
  lineCount: r.lineCount,
  refund: toPaise(r.refundedAmount ?? "0.00") > 0 ? { id: null, amount: r.refundedAmount, mode: null } : null,
  replay: true,
});

// One line's credit worked out by the rules. A rule that throws (earlier returns of the line that do not match it) is a refusal naming the item,
// never a 500 and never posted.
function figuresOf(saleLine, returnedBefore, quantity) {
  try {
    return returnLineFigures({ saleLine, returnedBefore, quantity });
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw errors.validation(`${saleLine.itemName}, batch ${saleLine.batchNo}: ${error.message}`);
  }
}

async function saveIn(conn, actor, data, today) {
  const campusId = Number(actor.activeCampusId);

  // (1) The sale's mutex (false = not a sale of this campus: nothing is locked).
  if (!(await saleReturnRepository.lockSale(conn, data.saleId, campusId))) throw saleNotFound();

  // (2) A repeated request key: the credit note already made.
  const existing = await saleReturnRepository.findReturnByRequestId(conn, campusId, data.requestId);
  if (existing) return replayOf(existing);

  // (3) The sale: standing, with the dates in range. Its store is the return's store.
  const sale = await saleReturnRepository.getSaleForReturn(conn, data.saleId, campusId);
  if (!sale) throw saleNotFound();
  if (sale.status !== "ACTIVE") throw errors.validation("A cancelled sale cannot be returned.");
  if (!saleIsReturnable(sale)) throw notReturnable();
  if (data.returnDate < sale.saleDate) throw errors.validation("The return date cannot be before the sale date.");
  if (data.returnDate > today) throw errors.validation("The return date cannot be in the future.");
  const saleLines = await saleReturnRepository.getSaleLinesForReturn(conn, sale.id);
  const byId = new Map(saleLines.map((l) => [l.id, l]));

  // (4) Every line of the form is a line of this sale, named once (the schema refuses repeats; this also catches the line of another sale).
  const seen = new Set();
  const chosen = data.lines.map((line, index) => {
    const saleLine = byId.get(line.saleLineId);
    if (!saleLine) throw errors.validation("A line on the return is not a line of this sale.");
    if (seen.has(saleLine.id)) throw errors.validation(`${saleLine.itemName}, batch ${saleLine.batchNo} is on the return twice. Add the quantities together.`);
    seen.add(saleLine.id);
    return { lineNo: index + 1, saleLine, quantity: line.quantity };
  });

  // (5) The batches and the sale store's rows of them, locked (batch id ascending, then department id ascending).
  const departmentId = sale.departmentId;
  await stockService.lockStoreBatches(
    conn,
    actor,
    chosen.map((c) => ({ batchId: c.saleLine.batchId, departmentId })),
  );

  // (6) The credit note number, BEFORE the FOR SHARE read below.
  const { formatted: returnNo } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: CREDIT_NOTE_SERIES });

  // (7) What earlier returns took from each line (a locking read: it sees a return committed while this one waited).
  const returned = await saleReturnRepository.sumReturnedBySaleLine(
    conn,
    sale.id,
    chosen.map((c) => c.saleLine.id),
  );

  // (8) The rules. Stock goes back whatever the store holds now (there is no on-hand cap), so only what was sold and not yet returned limits it.
  const lines = chosen.map((c) => {
    const sl = c.saleLine;
    const before = returned.get(sl.id);
    const returnable = returnableQuantity({ sold: sl.quantity, returned: before.quantity });
    if (c.quantity > returnable) throw errors.validation(`${sl.itemName}, batch ${sl.batchNo}: only ${returnable} still to return (${c.quantity} entered).`);
    return { ...c, figures: figuresOf(sl, before, c.quantity) };
  });
  const totals = returnTotals(lines.map((l) => l.figures));

  // (9) Header and lines.
  const returnId = await saleReturnRepository.insertReturn(conn, {
    campusId,
    departmentId,
    saleId: sale.id,
    returnNo,
    returnDate: data.returnDate,
    reason: data.reason,
    taxableTotal: totals.taxableTotal,
    cgstTotal: totals.cgstTotal,
    sgstTotal: totals.sgstTotal,
    roundOff: totals.roundOff,
    totalAmount: totals.totalAmount,
    requestId: data.requestId,
    createdBy: actor.id,
  });
  for (const l of lines) {
    await saleReturnRepository.insertReturnLine(conn, {
      returnId,
      lineNo: l.lineNo,
      saleLineId: l.saleLine.id,
      itemId: l.saleLine.itemId,
      batchId: l.saleLine.batchId,
      quantity: l.quantity,
      taxableAmount: l.figures.taxableAmount,
      cgstAmount: l.figures.cgstAmount,
      sgstAmount: l.figures.sgstAmount,
      lineTotal: l.figures.lineTotal,
    });
  }

  // (10) Stock back into the SALE's store (never the user's current department), batch id ascending, with the ledger rows. An expired batch can
  // come back too (it stays unsellable).
  for (const l of [...lines].sort((a, b) => a.saleLine.batchId - b.saleLine.batchId || a.lineNo - b.lineNo)) {
    await stockService.restore(conn, actor, {
      batchId: l.saleLine.batchId,
      departmentId,
      quantity: l.quantity,
      reason: `Sale return ${returnNo}`,
      sourceType: "PHARMACY_SALE_RETURN",
      sourceId: returnId,
    });
  }

  // (11) Refund now: the credit note's face value, but never more than the sale owes (paid less what is already given back, with the EXACT sum
  // of every return's line totals, this one included). Nothing owed = no refund row.
  let refund = null;
  if (data.refundNow) {
    const credited = await saleReturnRepository.sumReturnsCreditedForSale(conn, sale.id);
    const owed = toPaise(refundDue({ paid: sale.paidAmount, total: sale.totalAmount, returnsCredited: credited, refunded: sale.refundedAmount }));
    const amountP = Math.min(toPaise(totals.totalAmount), owed);
    if (amountP > 0) {
      const amount = fromPaise(amountP);
      const refundId = await saleReturnRepository.insertRefundForReturn(conn, {
        campusId,
        saleId: sale.id,
        returnId,
        amount,
        mode: data.refundNow.mode,
        reference: data.refundNow.reference,
        refundedBy: actor.id,
      });
      await audit(actor, conn, {
        eventType: "PHARMACY_REFUND_GIVEN",
        entityType: "pharmacy_refunds",
        entityId: refundId,
        summary: `Refund given for sale ${sale.saleNo} against credit note ${returnNo}`,
        newValues: { saleId: sale.id, returnId, creditNoteNo: returnNo, mode: data.refundNow.mode, amount },
      });
      refund = { id: refundId, amount, mode: data.refundNow.mode };
    }
  }

  // (12) Audit: ids and totals only (no patient details, no medicines).
  await audit(actor, conn, {
    eventType: "SALE_RETURN_CREATED",
    entityId: returnId,
    summary: `Sale return ${returnNo} against sale ${sale.saleNo}`,
    newValues: {
      returnNo,
      saleId: sale.id,
      departmentId,
      returnDate: data.returnDate,
      lineCount: lines.length,
      taxableTotal: totals.taxableTotal,
      totalAmount: totals.totalAmount,
      refundAmount: refund?.amount ?? "0.00",
    },
  });
  return { id: returnId, returnNo, totalAmount: totals.totalAmount, lineCount: lines.length, refund };
}

export const pharmacySaleReturnService = {
  // What the return screen needs first: today, the recent standing sales to pick from (last PICKER_DAYS days, bounded; `q` narrows by sale number,
  // UHID, name or mobile) and whether this user may also give the money back at once.
  async formOptions(actor, { q } = {}) {
    await requirePermission(actor, RETURN_RIGHTS.ADD);
    const today = todayInClinic();
    const text = typeof q === "string" && q.trim() ? q.trim().slice(0, 40) : undefined;
    const sales = await saleReturnRepository.listReturnableSales(db, actor.activeCampusId, { from: addDays(today, -PICKER_DAYS), q: text });
    // A sale whose lines do not add up to its total (a pre-GST sale with a whole-sale discount) is shown disabled with the reason.
    const rows = sales.map((sale) => (saleIsReturnable(sale) ? { ...sale, notReturnableReason: null } : { ...sale, notReturnableReason: NOT_RETURNABLE }));
    return { today, sales: rows, pickerDays: PICKER_DAYS, canRefund: hasPermission(actor, REFUND_ADD_RIGHT) };
  },

  // A sale to return against, per line: sold, already returned, what can be returned now, the line's own figures and the credit taken so far (so
  // the screen works the credit out with the same rules as the server), plus what the sale owes the patient now. Read only, no row locks held:
  // the save checks everything again under lock. A fully returned sale gives lines with returnable 0 (the screen says so).
  async saleForReturn(actor, saleId) {
    await requirePermission(actor, RETURN_RIGHTS.ADD);
    const id = positiveId(saleId);
    if (!id) throw saleNotFound();
    const campusId = Number(actor.activeCampusId);
    const sale = await saleReturnRepository.getSaleForReturn(db, id, campusId);
    if (!sale) throw saleNotFound();
    if (sale.status !== "ACTIVE") throw errors.validation("A cancelled sale cannot be returned.");
    if (!saleIsReturnable(sale)) throw notReturnable();
    const saleLines = await saleReturnRepository.getSaleLinesForReturn(db, sale.id);
    const [returned, credited] = await Promise.all([
      saleReturnRepository.sumReturnedBySaleLine(
        db,
        sale.id,
        saleLines.map((l) => l.id),
      ),
      saleReturnRepository.sumReturnsCreditedForSale(db, sale.id),
    ]);
    return {
      sale,
      lines: saleLines.map((l) => {
        const before = returned.get(l.id);
        return {
          saleLineId: l.id,
          lineNo: l.lineNo,
          itemId: l.itemId,
          itemCode: l.itemCode,
          itemName: l.itemName,
          batchId: l.batchId,
          batchNo: l.batchNo,
          expiryDate: l.expiryDate,
          sold: l.quantity,
          returned: before.quantity,
          returnable: returnableQuantity({ sold: l.quantity, returned: before.quantity }),
          rate: l.rate,
          gstRate: l.gstRate,
          netAmount: l.netAmount,
          taxableAmount: l.taxableAmount,
          cgstAmount: l.cgstAmount,
          sgstAmount: l.sgstAmount,
          returnedBefore: before,
        };
      }),
      money: {
        paid: sale.paidAmount,
        refunded: sale.refundedAmount,
        returnsCredited: credited,
        refundDue: refundDue({ paid: sale.paidAmount, total: sale.totalAmount, returnsCredited: credited, refunded: sale.refundedAmount }),
      },
    };
  },

  // Bring medicine back against a sale. A repeated request key returns the credit note already made. Giving the money back now needs the refund
  // right as well.
  async save(actor, input) {
    await requirePermission(actor, RETURN_RIGHTS.ADD);
    const data = saveSaleReturnSchema.parse(input);
    if (data.refundNow) await requirePermission(actor, REFUND_ADD_RIGHT);
    const today = todayInClinic();
    const campusId = Number(actor.activeCampusId);
    try {
      return await withTransaction((conn) => saveIn(conn, actor, data, today));
    } catch (error) {
      // A double submit: the second waited on the sale lock while the first committed, then found the quantity already returned and refused. The
      // request key read again here, outside the rolled-back transaction, sees the committed return: report it as the replay it is.
      if (error instanceof AppError && (error.status === 400 || error.status === 409)) {
        const again = await saleReturnRepository.findReturnByRequestId(db, campusId, data.requestId);
        if (again) return replayOf(again);
        throw error;
      }
      if (isDuplicateEntryError(error)) {
        const again = await saleReturnRepository.findReturnByRequestId(db, campusId, data.requestId);
        if (again) return replayOf(again);
        throw errors.conflict(DUPLICATE);
      }
      throw asStockBusy(error);
    }
  },

  // A page of credit notes: a date range (default the last 30 days) and an optional return / sale number, UHID or name.
  async listRecent(actor, filter = {}) {
    await requirePermission(actor, RETURN_RIGHTS.VIEW);
    const f = saleReturnFilterSchema.parse(filter ?? {});
    const to = f.to ?? todayInClinic();
    const from = f.from ?? addDays(to, -30);
    if (from > to) throw errors.validation("The start date is after the end date.");
    if (daysBetween(from, to) > MAX_RANGE_DAYS) throw errors.validation(`Choose a range of at most ${MAX_RANGE_DAYS} days.`);
    const { rows, total } = await saleReturnRepository.listReturns(db, actor.activeCampusId, { from, to, q: f.q, page: f.page });
    return { rows, total, page: f.page, pageSize: PAGE_SIZE, from, to };
  },

  async get(actor, id) {
    await requirePermission(actor, RETURN_RIGHTS.VIEW);
    const returnId = positiveId(id);
    if (!returnId) throw notFound();
    const saleReturn = await saleReturnRepository.getReturn(db, returnId, Number(actor.activeCampusId));
    if (!saleReturn) throw notFound();
    const { lines, ...header } = saleReturn;
    return { saleReturn: header, lines };
  },

  // What the credit note print shows: the clinic, the sale (number, date, patient), the lines with their tax, the totals with the round-off, the
  // reason and the money given back at once. The print is audited.
  async document(actor, id) {
    await requirePermission(actor, RETURN_RIGHTS.PRINT);
    const returnId = positiveId(id);
    if (!returnId) throw notFound();
    const saleReturn = await saleReturnRepository.getReturn(db, returnId, Number(actor.activeCampusId));
    if (!saleReturn) throw notFound();
    const campus = await purchaseOrderRepository.getCampusTax(actor.activeCampusId);
    const { lines, ...header } = saleReturn;
    await withTransaction((conn) =>
      audit(actor, conn, {
        eventType: "SALE_RETURN_PRINTED",
        entityId: header.id,
        summary: `Credit note ${header.returnNo} printed`,
        newValues: { returnNo: header.returnNo },
      }),
    );
    return {
      saleReturn: header,
      lines,
      clinic: { name: campus?.name ?? null, gstin: campus?.gstin ?? null, stateCode: campus?.stateCode ?? null },
      sale: { id: header.saleId, saleNo: header.saleNo, saleDate: header.saleDate, uhid: header.uhid, partyName: header.partyName },
      tax: { cgst: header.cgstTotal, sgst: header.sgstTotal },
      totals: { taxable: header.taxableTotal, cgst: header.cgstTotal, sgst: header.sgstTotal, roundOff: header.roundOff, total: header.totalAmount },
      reason: header.reason,
      refund: { amount: header.refundedAmount },
    };
  },
};
