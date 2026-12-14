import "server-only";
import { z } from "zod";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { numberingService } from "@/features/numbering-series/services/numberingService";
import * as masterRepository from "@/features/inventory/repositories/masterRepository";
import { addDays } from "@/features/inventory/rules/stock-rules";
import { storeMapService } from "@/features/store-map/services/storeMapService";
import * as storeMapRepository from "@/features/store-map/repositories/storeMapRepository";
import { gstRateService } from "@/features/gst-rate/services/gstRateService";
import * as purchaseOrderRepository from "@/features/purchase/repositories/purchaseOrderRepository";
import { canTransition, documentTotals, lineFigures, supplyType } from "@/features/purchase/rules/purchase-rules";
import { PAGE_SIZE } from "@/features/purchase/constants/purchase-constants";
import { poFilterSchema, reasonSchema, savePoSchema, updatePoSchema } from "@/features/purchase/validations/purchase-validation";

// The one owner of purchase_orders and their lines. Order inside a write: permission -> validate -> one transaction (rules, number, rows, audit).
// A purchase order has no stock effect: stock moves only when goods are received (the goods receipt service).

const MISSING_STATE = "Set the clinic state and the supplier's state first.";

const notFound = () => new AppError("Purchase order not found.", { code: "PURCHASE_ORDER_NOT_FOUND", status: 404 });
const notInStatus = (action) => errors.conflict(`This purchase order can no longer be ${action} in its current status.`);

const filterSchema = poFilterSchema.extend({
  departmentId: z.coerce.number().int().positive().optional().catch(undefined),
  q: z.string().trim().max(30).optional().catch(undefined),
});

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "purchase_orders", ...entry }, conn);
}

// A PO of this campus, locked for the rest of the transaction; 404 for anything else (another campus looks the same as a missing one).
async function lockPo(actor, id, conn) {
  const po = await purchaseOrderRepository.getPoForUpdate(Number(id), conn);
  if (!po || po.campusId !== Number(actor.activeCampusId)) throw notFound();
  return po;
}

// Everything a PO needs checked and worked out, inside the caller's transaction: the receiving store, the supplier, the clinic and supplier
// states (refused when either is missing: nothing is guessed), the GST rates, the items and the figures of every line and the document.
async function prepare(conn, actor, data) {
  const departmentId = await storeMapService.resolveDepartment(conn, actor, "PURCHASE", data.departmentId ?? null);

  const supplier = await masterRepository.getSupplier(data.supplierId, conn);
  if (!supplier || supplier.campusId !== Number(actor.activeCampusId)) throw errors.validation("Choose a supplier that exists.");
  if (!supplier.isActive) throw errors.validation("Choose a supplier that is in use.");

  const campus = await purchaseOrderRepository.getCampusTax(actor.activeCampusId, conn);
  const supply = supplyType(supplier.stateCode, campus?.stateCode);
  if (supply === null) throw errors.validation(MISSING_STATE);

  if (data.expectedDate && data.expectedDate < data.poDate) throw errors.validation("The expected date cannot be before the order date.");

  for (const rate of new Set(data.lines.map((l) => l.gstRate))) await gstRateService.assertUsable(conn, actor.activeCampusId, rate);

  const items = new Map();
  for (const line of data.lines) {
    if (items.has(line.itemId)) continue;
    const item = await masterRepository.getItem(line.itemId, conn);
    if (!item || item.campusId !== Number(actor.activeCampusId)) throw errors.validation("An item on the order was not found.");
    if (!item.isActive) throw errors.validation(`${item.name} is no longer in use. Remove it from the order.`);
    items.set(item.id, item);
  }

  const lines = data.lines.map((line, index) => {
    const figures = lineFigures({ quantity: line.quantity, unitCost: line.unitCost, discountPercent: line.discountPercent, gstRate: line.gstRate, supply });
    return { ...line, lineNo: index + 1, item: items.get(line.itemId), figures };
  });
  const totals = documentTotals(lines.map((l) => l.figures));
  return { departmentId, supplier, supply, lines, totals };
}

const headerOf = (data, prepared, status, issuedBy) => ({
  supplierId: prepared.supplier.id,
  departmentId: prepared.departmentId,
  poDate: data.poDate,
  expectedDate: data.expectedDate ?? null,
  status,
  supplyType: prepared.supply,
  subtotal: prepared.totals.subtotal,
  discountTotal: prepared.totals.discountTotal,
  taxableTotal: prepared.totals.taxableTotal,
  cgstTotal: prepared.totals.cgstTotal,
  sgstTotal: prepared.totals.sgstTotal,
  igstTotal: prepared.totals.igstTotal,
  roundOff: prepared.totals.roundOff,
  totalAmount: prepared.totals.totalAmount,
  notes: data.notes ?? null,
  issuedBy,
});

async function writeLines(poId, lines, conn) {
  for (const l of lines) {
    await purchaseOrderRepository.insertPoLine(
      {
        poId,
        lineNo: l.lineNo,
        itemId: l.item.id,
        hsnCode: l.item.hsnCode,
        orderedQuantity: l.quantity,
        unitCost: l.unitCost,
        discountPercent: l.discountPercent,
        gstRate: l.gstRate,
        taxableAmount: l.figures.taxable,
        cgstAmount: l.figures.cgst,
        sgstAmount: l.figures.sgst,
        igstAmount: l.figures.igst,
        lineTotal: l.figures.lineTotal,
      },
      conn,
    );
  }
}

const summaryOf = (po) => ({ id: po.id, poNo: po.poNo, status: po.status, totalAmount: po.totalAmount, lineCount: po.lineCount ?? null });

// Creates a PO inside the caller's transaction (the caller has checked its own permission and parsed `data` with savePoSchema's shape):
// number from the PURCHASE_ORDER series, header + lines, audit PURCHASE_ORDER_CREATED (+ PURCHASE_ORDER_ISSUED when `data.intent` is ISSUE).
// A request key already used returns the PO it made (replay = same result, nothing written). Also used by the reorder list.
export async function createPurchaseOrderIn(conn, actor, data) {
  const issue = data.intent === "ISSUE";
  if (data.poType === "DIRECT" && !issue) throw errors.validation("A direct purchase order is issued as it is made. It cannot be saved as a draft.");

  if (data.requestId) {
    const existing = await purchaseOrderRepository.findPoByRequestId(actor.activeCampusId, data.requestId, conn);
    if (existing) return { ...summaryOf(existing), replay: true };
  }

  const prepared = await prepare(conn, actor, data);
  const { formatted: poNo } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: "PURCHASE_ORDER" });
  const status = issue ? "ISSUED" : "DRAFT";
  const poId = await purchaseOrderRepository.insertPo(
    { ...headerOf(data, prepared, status, issue ? actor.id : null), campusId: actor.activeCampusId, poNo, poType: data.poType, requestId: data.requestId ?? null, createdBy: actor.id },
    conn,
  );
  await writeLines(poId, prepared.lines, conn);

  const summary = { id: poId, poNo, status, totalAmount: prepared.totals.totalAmount, lineCount: prepared.lines.length };
  await audit(actor, conn, {
    eventType: "PURCHASE_ORDER_CREATED",
    entityId: poId,
    summary: `Purchase order ${poNo} created for ${prepared.supplier.code} (${data.poType}, ${status})`,
    newValues: { poNo, poType: data.poType, status, supplierId: prepared.supplier.id, departmentId: prepared.departmentId, supplyType: prepared.supply, lineCount: summary.lineCount, totalAmount: summary.totalAmount },
  });
  if (issue) {
    await audit(actor, conn, { eventType: "PURCHASE_ORDER_ISSUED", entityId: poId, summary: `Purchase order ${poNo} issued`, newValues: { poNo, totalAmount: summary.totalAmount } });
  }
  return summary;
}

export const purchaseOrderService = {
  // What the order screen needs: today, the suppliers and items in use, the stores mapped to Purchase and the GST rates in force.
  async formOptions(actor) {
    // The order desk is opened to add a new order (ADD) or to change a draft (EDIT); issuing from it still needs ADD (update/issue check it).
    if (!hasPermission(actor, "PUR.PO.ADD")) await requirePermission(actor, "PUR.PO.EDIT");
    const campusId = actor.activeCampusId;
    const [suppliers, items, gstRates, stores, lastCosts, campus] = await Promise.all([
      masterRepository.listSuppliers(campusId, { activeOnly: true }),
      masterRepository.listItems(campusId, { activeOnly: true }),
      gstRateService.optionsFor(campusId),
      storeMapRepository.listModuleStores(campusId, "PURCHASE"),
      purchaseOrderRepository.lastCostsByItem(campusId),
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
        defaultGstRate: i.defaultGstRate,
        preferredSupplierId: i.preferredSupplierId,
        lastCost: lastCosts.get(i.id) ?? null,
      })),
      gstRates: gstRates.map((r) => r.rate),
    };
  },

  // A page of purchase orders: a date range (default the last 30 days) and optional status, supplier, store, type and PO number.
  async list(actor, filter = {}) {
    await requirePermission(actor, "PUR.PO.VIEW");
    const f = filterSchema.parse(filter ?? {});
    const to = f.to ?? todayInClinic();
    const from = f.from ?? addDays(to, -30);
    if (from > to) throw errors.validation("The start date is after the end date.");
    const { rows, total } = await purchaseOrderRepository.listPos(actor.activeCampusId, {
      status: f.status,
      supplierId: f.supplierId,
      departmentId: f.departmentId,
      poType: f.poType,
      q: f.q || undefined,
      from,
      to,
      limit: PAGE_SIZE,
      offset: (f.page - 1) * PAGE_SIZE,
    });
    return { rows, total, page: f.page, pageSize: PAGE_SIZE };
  },

  async get(actor, id) {
    await requirePermission(actor, "PUR.PO.VIEW");
    const po = await purchaseOrderRepository.getPo(Number(id));
    if (!po || po.campusId !== Number(actor.activeCampusId)) throw notFound();
    const [lines, receipts] = await Promise.all([purchaseOrderRepository.listPoLines(po.id), purchaseOrderRepository.listPoReceipts(po.id)]);
    return { po, lines, receipts };
  },

  // Save a new order as a draft or issue it. A repeated request key returns the order already made.
  async save(actor, input) {
    await requirePermission(actor, "PUR.PO.ADD");
    const data = savePoSchema.parse(input);
    try {
      return await withTransaction((conn) => createPurchaseOrderIn(conn, actor, data));
    } catch (error) {
      // Two clicks racing: the other one wrote first, so this one reports that order.
      if (isDuplicateEntryError(error)) {
        const existing = await purchaseOrderRepository.findPoByRequestId(actor.activeCampusId, data.requestId);
        if (existing) return { ...summaryOf(existing), replay: true };
        throw errors.conflict("A number was just used. Try again.");
      }
      throw error;
    }
  },

  // Change a draft (header and lines replaced); with intent ISSUE it is issued as well.
  async update(actor, id, input) {
    await requirePermission(actor, "PUR.PO.EDIT");
    const data = updatePoSchema.parse(input);
    if (Number(id) !== data.poId) throw errors.validation("The purchase order does not match the form.");
    // Issuing is a separate right: EDIT alone changes a draft but never issues it.
    if (data.intent === "ISSUE") await requirePermission(actor, "PUR.PO.ADD");
    return withTransaction(async (conn) => {
      const po = await lockPo(actor, id, conn);
      if (!canTransition(po.status, "edit")) throw errors.conflict("Only a draft purchase order can be changed.");
      if (data.poType !== po.poType) throw errors.validation("The type of a purchase order cannot be changed.");
      const issue = data.intent === "ISSUE";
      const prepared = await prepare(conn, actor, data);
      await purchaseOrderRepository.updatePoHeader(po.id, headerOf(data, prepared, issue ? "ISSUED" : "DRAFT", issue ? actor.id : null), conn);
      await purchaseOrderRepository.deletePoLines(po.id, conn);
      await writeLines(po.id, prepared.lines, conn);
      await audit(actor, conn, {
        eventType: "PURCHASE_ORDER_UPDATED",
        entityId: po.id,
        summary: `Purchase order ${po.poNo} changed`,
        oldValues: { supplierId: po.supplierId, totalAmount: po.totalAmount },
        newValues: { supplierId: prepared.supplier.id, departmentId: prepared.departmentId, supplyType: prepared.supply, lineCount: prepared.lines.length, totalAmount: prepared.totals.totalAmount },
      });
      if (issue) {
        await audit(actor, conn, { eventType: "PURCHASE_ORDER_ISSUED", entityId: po.id, summary: `Purchase order ${po.poNo} issued`, newValues: { poNo: po.poNo, totalAmount: prepared.totals.totalAmount } });
      }
      return { id: po.id, poNo: po.poNo, status: issue ? "ISSUED" : "DRAFT", totalAmount: prepared.totals.totalAmount, lineCount: prepared.lines.length };
    });
  },

  // A saved draft becomes an issued order (the figures were fixed when it was saved).
  async issue(actor, id) {
    await requirePermission(actor, "PUR.PO.ADD");
    return withTransaction(async (conn) => {
      const po = await lockPo(actor, id, conn);
      if (!canTransition(po.status, "issue")) throw notInStatus("issued");
      await purchaseOrderRepository.markIssued(po.id, actor.id, conn);
      await audit(actor, conn, { eventType: "PURCHASE_ORDER_ISSUED", entityId: po.id, summary: `Purchase order ${po.poNo} issued`, newValues: { poNo: po.poNo, totalAmount: po.totalAmount } });
      return { id: po.id, poNo: po.poNo, status: "ISSUED" };
    });
  },

  // Cancel a draft or an issued order that has received nothing, with a reason.
  async cancel(actor, id, input) {
    await requirePermission(actor, "PUR.PO.CANCEL.ADD");
    const reason = reasonSchema.parse(input?.reason);
    return withTransaction(async (conn) => {
      const po = await lockPo(actor, id, conn);
      if (!canTransition(po.status, "cancel")) throw notInStatus("cancelled");
      const lines = await purchaseOrderRepository.listPoLines(po.id, conn);
      if (lines.some((l) => l.receivedQuantity > 0)) throw errors.conflict("Goods were already received against this purchase order. Close it instead.");
      await purchaseOrderRepository.markCancelled(po.id, actor.id, reason, conn);
      await audit(actor, conn, { eventType: "PURCHASE_ORDER_CANCELLED", entityId: po.id, summary: `Purchase order ${po.poNo} cancelled`, oldValues: { status: po.status }, newValues: { status: "CANCELLED", reason } });
      return { id: po.id, poNo: po.poNo, status: "CANCELLED" };
    });
  },

  // Close a partly received order (the rest will not come), with a reason.
  async close(actor, id, input) {
    await requirePermission(actor, "PUR.PO.CLOSE.ADD");
    const reason = reasonSchema.parse(input?.reason);
    return withTransaction(async (conn) => {
      const po = await lockPo(actor, id, conn);
      if (!canTransition(po.status, "close")) throw errors.conflict("Only a partly received purchase order can be closed.");
      await purchaseOrderRepository.markClosed(po.id, actor.id, reason, conn);
      await audit(actor, conn, { eventType: "PURCHASE_ORDER_CLOSED", entityId: po.id, summary: `Purchase order ${po.poNo} closed`, oldValues: { status: po.status }, newValues: { status: "CLOSED", reason } });
      return { id: po.id, poNo: po.poNo, status: "CLOSED" };
    });
  },

  // What the print view shows: the order, the supplier's and the clinic's GSTIN, the lines, the tax split and the totals. The print is audited.
  async document(actor, id) {
    await requirePermission(actor, "PUR.PO.PRINT");
    const po = await purchaseOrderRepository.getPo(Number(id));
    if (!po || po.campusId !== Number(actor.activeCampusId)) throw notFound();
    const [lines, campus] = await Promise.all([purchaseOrderRepository.listPoLines(po.id), purchaseOrderRepository.getCampusTax(actor.activeCampusId)]);
    await withTransaction((conn) =>
      audit(actor, conn, { eventType: "PURCHASE_ORDER_PRINTED", entityId: po.id, summary: `Purchase order ${po.poNo} printed`, newValues: { poNo: po.poNo, status: po.status } }),
    );
    return {
      po,
      lines,
      clinic: { name: campus?.name ?? null, gstin: campus?.gstin ?? null, stateCode: campus?.stateCode ?? null },
      supplier: { name: po.supplierName, code: po.supplierCode, gstin: po.supplierGstin, stateCode: po.supplierStateCode },
      tax: { supplyType: po.supplyType, cgst: po.cgstTotal, sgst: po.sgstTotal, igst: po.igstTotal },
      totals: { subtotal: po.subtotal, discount: po.discountTotal, taxable: po.taxableTotal, roundOff: po.roundOff, total: po.totalAmount },
    };
  },
};
