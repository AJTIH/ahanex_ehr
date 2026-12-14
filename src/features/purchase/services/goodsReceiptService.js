import "server-only";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, asStockBusy, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { numberingService } from "@/features/numbering-series/services/numberingService";
import * as masterRepository from "@/features/inventory/repositories/masterRepository";
import { addDays } from "@/features/inventory/rules/stock-rules";
import { stockService } from "@/features/inventory/services/stockService";
import { storeMapService } from "@/features/store-map/services/storeMapService";
import * as storeMapRepository from "@/features/store-map/repositories/storeMapRepository";
import { gstRateService } from "@/features/gst-rate/services/gstRateService";
import * as purchaseOrderRepository from "@/features/purchase/repositories/purchaseOrderRepository";
import * as goodsReceiptRepository from "@/features/purchase/repositories/goodsReceiptRepository";
import { canTransition, documentTotals, lineFigures, poStatusAfterReceipt, supplyType } from "@/features/purchase/rules/purchase-rules";
import { PAGE_SIZE, PO_STATUSES, RECEIPT_TYPE_VALUES } from "@/features/purchase/constants/purchase-constants";
import { saveGrnSchema } from "@/features/purchase/validations/purchase-validation";

// The one owner of purchase_receipts and their lines (goods receipts, GRN), taking over from the old inventory receipt service. A receipt is the
// stock event: against a purchase order (PO) or direct. Order inside the write: permission -> validate -> one transaction (PO and its lines locked,
// rules, number, receipt + lines, stock and ledger through stockService, PO received quantity and status, audit). A receipt is never edited or
// deleted. Lock order of a PO receipt: the PO row, then its lines in id order, then the GOODS_RECEIPT number, then the batches and store rows
// (stockService); a direct receipt takes the same order without the PO, so two receipts never wait on each other in a circle.

const MISSING_STATE = "Set the clinic state and the supplier's state first.";
const DUPLICATE = "This supplier invoice has already been received, or a number was just used. Check the receipts list.";
const FULLY_RECEIVED = "All ordered goods received.";

const notFound = () => new AppError("Goods receipt not found.", { code: "GOODS_RECEIPT_NOT_FOUND", status: 404 });
const poNotFound = () => new AppError("Purchase order not found.", { code: "PURCHASE_ORDER_NOT_FOUND", status: 404 });
const notReceivable = (status) => errors.conflict(`This purchase order is ${(PO_STATUSES[status]?.label ?? status).toLowerCase()} and cannot be received.`);

const filterSchema = z.object({
  receiptType: z.enum(RECEIPT_TYPE_VALUES).optional().catch(undefined),
  supplierId: z.coerce.number().int().positive().optional().catch(undefined),
  departmentId: z.coerce.number().int().positive().optional().catch(undefined),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  q: z.string().trim().max(40).optional().catch(undefined),
  page: z.coerce.number().int().min(1).catch(1),
});

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "purchase_receipts", ...entry }, conn);
}

// What a repeated request key gets back: the receipt it already made (nothing is written again).
const replayOf = (r) => ({ id: r.id, receiptNo: r.receiptNo, totalAmount: r.totalAmount, lineCount: r.lineCount, poStatus: r.poStatus ?? null, replay: true });

// A PO of this campus, locked with its lines (the PO row first, then the lines in id order) and checked: it can be received, the store and the
// supplier on the form are its own.
async function lockOrder(conn, actor, data) {
  const po = await purchaseOrderRepository.getPoForUpdate(data.poId, conn);
  if (!po || po.campusId !== Number(actor.activeCampusId)) throw poNotFound();
  if (!canTransition(po.status, "receive")) throw notReceivable(po.status);
  if (data.departmentId !== null && data.departmentId !== po.departmentId) throw errors.validation("The goods of a purchase order go into its own store. Choose the order's store.");
  if (data.supplierId !== po.supplierId) throw errors.validation("The supplier must be the purchase order's supplier.");
  const lines = await purchaseOrderRepository.getPoLinesForUpdate(po.id, conn);
  return { po, lines };
}

// Everything a receipt needs checked and worked out inside the transaction: the store, the supplier, the supply type (refused when either state
// is missing: nothing is guessed), the GST rates, the items, the batch rules, the PO lines and the figures of every line and the document.
async function prepare(conn, actor, data, today, order) {
  const campusId = Number(actor.activeCampusId);
  // The store: a PO's own store (still mapped to Purchase and usable), or for a direct receipt the requested store when it is mapped to Purchase,
  // else Purchase's default (none mapped = 409, nothing written).
  const departmentId = await storeMapService.resolveDepartment(conn, actor, "PURCHASE", order ? order.po.departmentId : (data.departmentId ?? null));

  const supplier = await masterRepository.getSupplier(data.supplierId, conn);
  if (!supplier || supplier.campusId !== campusId) throw errors.validation("Choose a supplier that exists.");
  if (!supplier.isActive) throw errors.validation("Choose a supplier that is in use.");

  const campus = await purchaseOrderRepository.getCampusTax(campusId, conn);
  const supply = supplyType(supplier.stateCode, campus?.stateCode);
  if (supply === null) throw errors.validation(MISSING_STATE);

  // Every GST rate on the receipt must be an active rate of the GST rates master in force today (each distinct rate checked once).
  for (const rate of new Set(data.lines.map((l) => l.gstRate))) await gstRateService.assertUsable(conn, campusId, rate);

  const items = new Map();
  for (const line of data.lines) {
    if (items.has(line.itemId)) continue;
    const item = await masterRepository.getItem(line.itemId, conn);
    if (!item || item.campusId !== campusId) throw errors.validation("An item on the receipt was not found.");
    if (!item.isActive) throw errors.validation(`${item.name} is no longer in use. Remove it from the receipt.`);
    items.set(item.id, item);
  }

  const poLines = order ? new Map(order.lines.map((l) => [l.id, l])) : null;
  const lines = data.lines.map((line, index) => {
    const item = items.get(line.itemId);
    if (item.trackExpiry && !line.expiryDate) throw errors.validation(`${item.name}: enter the expiry date.`);
    if (line.expiryDate && line.expiryDate <= today) throw errors.validation(`${item.name}: batch ${line.batchNo} has expired or expires today. It cannot be received.`);
    if (order) {
      const poLine = line.poLineId === null ? null : poLines.get(line.poLineId);
      if (!poLine) throw errors.validation(`${item.name} is not a line of this purchase order.`);
      if (poLine.itemId !== item.id) throw errors.validation(`${item.name} is not the item of that purchase order line.`);
    } else if (line.poLineId !== null) {
      throw errors.validation("A direct receipt has no purchase order lines.");
    }
    const figures = lineFigures({ quantity: line.quantity, unitCost: line.unitCost, discountPercent: line.discountPercent, gstRate: line.gstRate, supply });
    return { ...line, lineNo: index + 1, item, figures, expiryDate: item.trackExpiry ? line.expiryDate : (line.expiryDate ?? null) };
  });

  // Over-receipt is refused: per PO line, the billed quantity of this receipt (free quantity not counted) may not pass what is still to receive.
  const receivedByPoLine = new Map();
  if (order) {
    for (const l of lines) receivedByPoLine.set(l.poLineId, (receivedByPoLine.get(l.poLineId) ?? 0) + l.quantity);
    for (const [poLineId, quantity] of receivedByPoLine) {
      const poLine = poLines.get(poLineId);
      const outstanding = poLine.orderedQuantity - poLine.receivedQuantity;
      if (quantity > outstanding) {
        const item = items.get(poLine.itemId);
        throw errors.validation(`${item.name}: only ${outstanding} ${item.unit} still to receive on the purchase order (${quantity} entered).`);
      }
    }
  }

  const totals = documentTotals(lines.map((l) => l.figures));
  return { departmentId, supplier, supply, lines, totals, receivedByPoLine };
}

async function receiveIn(conn, actor, data, today) {
  if (data.requestId) {
    const existing = await goodsReceiptRepository.findReceiptByRequestId(actor.activeCampusId, data.requestId, conn);
    if (existing) return replayOf(existing);
  }

  const order = data.receiptType === "PO" ? await lockOrder(conn, actor, data) : null;
  const prepared = await prepare(conn, actor, data, today, order);
  const { supplier, totals, lines, departmentId } = prepared;

  const { formatted: receiptNo } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: "GOODS_RECEIPT" });
  const receiptId = await goodsReceiptRepository.insertReceipt(
    {
      campusId: actor.activeCampusId,
      receiptNo,
      receiptType: data.receiptType,
      poId: order ? order.po.id : null,
      supplierId: supplier.id,
      departmentId,
      supplyType: prepared.supply,
      supplierInvoiceNo: data.supplierInvoiceNo,
      invoiceDate: data.invoiceDate,
      receiptDate: today,
      discountTotal: totals.discountTotal,
      taxableTotal: totals.taxableTotal,
      cgstTotal: totals.cgstTotal,
      sgstTotal: totals.sgstTotal,
      igstTotal: totals.igstTotal,
      roundOff: totals.roundOff,
      totalAmount: totals.totalAmount,
      notes: data.notes ?? null,
      requestId: data.requestId ?? null,
      createdBy: actor.id,
    },
    conn,
  );

  // Stock is posted in (item, batch) order, so two receipts that share batches lock them in the same order; line numbers keep the form's order.
  const byBatch = [...lines].sort((a, b) => a.item.id - b.item.id || (a.batchNo < b.batchNo ? -1 : a.batchNo > b.batchNo ? 1 : 0));
  for (const l of byBatch) {
    const { batchId } = await stockService.receiveBatch(conn, actor, { item: l.item, line: l, receiptId, departmentId });
    await goodsReceiptRepository.insertReceiptLine(
      {
        receiptId,
        lineNo: l.lineNo,
        poLineId: l.poLineId ?? null,
        itemId: l.item.id,
        hsnCode: l.item.hsnCode ?? null,
        batchId,
        quantity: l.quantity,
        freeQuantity: l.freeQuantity ?? 0,
        unitCost: l.unitCost,
        discountPercent: l.discountPercent,
        mrp: l.mrp,
        gstRate: l.gstRate,
        expiryDate: l.expiryDate,
        lineAmount: l.figures.gross,
        taxableAmount: l.figures.taxable,
        cgstAmount: l.figures.cgst,
        sgstAmount: l.figures.sgst,
        igstAmount: l.figures.igst,
        lineTotal: l.figures.lineTotal,
      },
      conn,
    );
  }

  // The PO: received quantity up (billed quantity only, in line id order), then its status.
  let poStatus = null;
  if (order) {
    for (const poLine of order.lines) {
      const quantity = prepared.receivedByPoLine.get(poLine.id);
      if (!quantity) continue;
      const changed = await purchaseOrderRepository.addReceivedQuantity(poLine.id, quantity, conn);
      if (!changed) throw errors.conflict("This purchase order was received by someone else just now. Reload it and try again.");
    }
    const after = order.lines.map((l) => ({ ...l, receivedQuantity: l.receivedQuantity + (prepared.receivedByPoLine.get(l.id) ?? 0) }));
    poStatus = poStatusAfterReceipt(after);
    await purchaseOrderRepository.markReceiptStatus(order.po.id, poStatus, actor.id, poStatus === "CLOSED" ? FULLY_RECEIVED : null, conn);
  }

  await audit(actor, conn, {
    eventType: "STOCK_RECEIVED",
    entityId: receiptId,
    summary: `Stock received: ${receiptNo} from ${supplier.code}, invoice ${data.supplierInvoiceNo}${order ? ` against ${order.po.poNo}` : ""}`,
    newValues: {
      receiptNo,
      receiptType: data.receiptType,
      poId: order ? order.po.id : null,
      poStatus,
      supplierId: supplier.id,
      supplierInvoiceNo: data.supplierInvoiceNo,
      departmentId,
      supplyType: prepared.supply,
      lineCount: lines.length,
      totalAmount: totals.totalAmount,
    },
  });
  return { id: receiptId, receiptNo, totalAmount: totals.totalAmount, lineCount: lines.length, poStatus };
}

export const goodsReceiptService = {
  // What the receipt screen needs: as the purchase order screen (today, suppliers, items, stores mapped to Purchase, GST rates in force) plus the
  // open orders (issued / partly received) with the quantity still to receive.
  async formOptions(actor) {
    await requirePermission(actor, "PUR.GRN.ADD");
    const campusId = actor.activeCampusId;
    const [suppliers, items, gstRates, stores, lastCosts, openOrders, campus] = await Promise.all([
      masterRepository.listSuppliers(campusId, { activeOnly: true }),
      masterRepository.listItems(campusId, { activeOnly: true }),
      gstRateService.optionsFor(campusId),
      storeMapRepository.listModuleStores(campusId, "PURCHASE"),
      purchaseOrderRepository.lastCostsByItem(campusId),
      purchaseOrderRepository.listOpenPos(campusId),
      purchaseOrderRepository.getCampusTax(campusId),
    ]);
    return {
      today: todayInClinic(),
      // The clinic's own state (null until Settings has it): the screen works out intra/inter-state live with the same rule as the server.
      clinicStateCode: campus?.stateCode ?? null,
      suppliers: suppliers.map((s) => ({ id: s.id, code: s.code, name: s.name, gstin: s.gstin ?? null, stateCode: s.stateCode })),
      stores: stores.filter((s) => s.usable).map((s) => ({ id: s.departmentId, name: s.departmentName, isDefault: s.isDefault })),
      items: items.map((i) => ({
        id: i.id,
        code: i.code,
        name: i.name,
        unit: i.unit,
        hsnCode: i.hsnCode,
        trackExpiry: i.trackExpiry,
        defaultGstRate: i.defaultGstRate,
        preferredSupplierId: i.preferredSupplierId,
        lastCost: lastCosts.get(i.id) ?? null,
      })),
      gstRates: gstRates.map((r) => r.rate),
      openOrders,
    };
  },

  // A PO to receive against, with each line's quantity still to receive. Only an issued or partly received order (draft, closed and
  // cancelled ones are refused).
  async orderForReceipt(actor, poId) {
    await requirePermission(actor, "PUR.GRN.ADD");
    const po = await purchaseOrderRepository.getPo(Number(poId));
    if (!po || po.campusId !== Number(actor.activeCampusId)) throw poNotFound();
    if (!canTransition(po.status, "receive")) throw notReceivable(po.status);
    const lines = await purchaseOrderRepository.listPoLines(po.id);
    return { po, lines: lines.map((l) => ({ ...l, outstanding: Math.max(0, l.orderedQuantity - l.receivedQuantity) })) };
  },

  // A page of receipts: a date range (default the last 30 days) and optional type, supplier, store and receipt / invoice number.
  async listRecent(actor, filter = {}) {
    await requirePermission(actor, "PUR.GRN.VIEW");
    const f = filterSchema.parse(filter ?? {});
    const to = f.to ?? todayInClinic();
    const from = f.from ?? addDays(to, -30);
    if (from > to) throw errors.validation("The start date is after the end date.");
    const { rows, total } = await goodsReceiptRepository.listReceipts(actor.activeCampusId, {
      from,
      to,
      receiptType: f.receiptType,
      supplierId: f.supplierId,
      departmentId: f.departmentId,
      q: f.q || undefined,
      limit: PAGE_SIZE,
      offset: (f.page - 1) * PAGE_SIZE,
    });
    return { rows, total, page: f.page, pageSize: PAGE_SIZE, from, to };
  },

  async get(actor, id) {
    await requirePermission(actor, "PUR.GRN.VIEW");
    const receipt = await goodsReceiptRepository.getReceipt(Number(id));
    if (!receipt || receipt.campusId !== Number(actor.activeCampusId)) throw notFound();
    const lines = await goodsReceiptRepository.listReceiptLines(receipt.id);
    return { receipt, lines };
  },

  // What the print view shows: the receipt, the supplier's and the clinic's GSTIN, the lines, the tax split and the totals. The print is audited.
  async document(actor, id) {
    await requirePermission(actor, "PUR.GRN.PRINT");
    const receipt = await goodsReceiptRepository.getReceipt(Number(id));
    if (!receipt || receipt.campusId !== Number(actor.activeCampusId)) throw notFound();
    const [lines, campus] = await Promise.all([goodsReceiptRepository.listReceiptLines(receipt.id), purchaseOrderRepository.getCampusTax(actor.activeCampusId)]);
    await withTransaction((conn) =>
      audit(actor, conn, { eventType: "GOODS_RECEIPT_PRINTED", entityId: receipt.id, summary: `Goods receipt ${receipt.receiptNo} printed`, newValues: { receiptNo: receipt.receiptNo } }),
    );
    return {
      receipt,
      lines,
      clinic: { name: campus?.name ?? null, gstin: campus?.gstin ?? null, stateCode: campus?.stateCode ?? null },
      supplier: { name: receipt.supplierName, code: receipt.supplierCode, gstin: receipt.supplierGstin, stateCode: receipt.supplierStateCode },
      tax: { supplyType: receipt.supplyType, cgst: receipt.cgstTotal, sgst: receipt.sgstTotal, igst: receipt.igstTotal },
      totals: { discount: receipt.discountTotal, taxable: receipt.taxableTotal, roundOff: receipt.roundOff, total: receipt.totalAmount },
    };
  },

  // Receive goods against a PO or direct. A repeated request key returns the receipt already made; the same supplier invoice twice is a 409.
  async receive(actor, input) {
    await requirePermission(actor, "PUR.GRN.ADD");
    const data = saveGrnSchema.parse(input);
    const today = todayInClinic();
    if (data.invoiceDate > today) throw errors.validation("The invoice date cannot be in the future.");
    try {
      return await withTransaction((conn) => receiveIn(conn, actor, data, today));
    } catch (error) {
      // A double submit of a PO receipt: the second waited on the PO row while the first committed, then (its snapshot fixed by the first,
      // plain request-key lookup) saw the order closed or its quantity received and refused. The request key read again here, outside the
      // rolled-back transaction, sees the committed receipt: report it as the replay it is. A locking read inside the transaction was not used:
      // FOR SHARE on a missing unique key takes a gap lock that a direct receipt's insert (holding the number lock) could deadlock with.
      if (data.receiptType === "PO" && error instanceof AppError && (error.status === 400 || error.status === 409)) {
        const existing = await goodsReceiptRepository.findReceiptByRequestId(actor.activeCampusId, data.requestId);
        if (existing) return replayOf(existing);
        throw error;
      }
      if (isDuplicateEntryError(error)) {
        // Two clicks racing: the other one wrote first (the transaction above rolled back), so this one reports that receipt.
        const existing = await goodsReceiptRepository.findReceiptByRequestId(actor.activeCampusId, data.requestId);
        if (existing) return replayOf(existing);
        throw errors.conflict(DUPLICATE);
      }
      throw asStockBusy(error);
    }
  },
};
