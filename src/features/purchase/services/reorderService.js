import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/authorization";
import { withTransaction } from "@/lib/db/transaction";
import { errors, isDuplicateEntryError } from "@/lib/errors";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import * as masterRepository from "@/features/inventory/repositories/masterRepository";
import { storeMapService } from "@/features/store-map/services/storeMapService";
import * as storeMapRepository from "@/features/store-map/repositories/storeMapRepository";
import * as purchaseOrderRepository from "@/features/purchase/repositories/purchaseOrderRepository";
import * as reorderRepository from "@/features/purchase/repositories/reorderRepository";
import { createPurchaseOrderIn } from "@/features/purchase/services/purchaseOrderService";
import { reorderShortfall, suggestedQuantity } from "@/features/purchase/rules/purchase-rules";
import { reorderCreateSchema, savePoSchema } from "@/features/purchase/validations/purchase-validation";

// The reorder list: items of a Purchase store that are below their reorder level (stock plus open orders), and one draft purchase order per
// supplier made from the chosen ones. The purchase order service owns the orders; this service only works out what to order and calls it
// inside its own transaction. Nothing here changes stock.

const suggestionsSchema = z.object({ departmentId: z.coerce.number().int().positive().optional().catch(undefined) });

// One PO per supplier group, each with its own request key derived from the form's key and the supplier, so a repeated submit (a double click,
// a resend) finds the orders it already made instead of making them again.
function groupRequestId(requestId, supplierId) {
  const hex = createHash("sha256").update(`${requestId}:${supplierId}`).digest("hex");
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

async function createAll(actor, data) {
  return withTransaction(async (conn) => {
    const itemIds = data.groups.flatMap((g) => g.lines.map((l) => l.itemId));
    const duplicate = itemIds.find((itemId, i) => itemIds.indexOf(itemId) !== i);
    if (duplicate !== undefined) throw errors.validation("An item is chosen twice. Choose each item once.");

    const supplierIds = data.groups.map((g) => g.supplierId).filter((id) => id !== null);
    if (supplierIds.some((id, i) => supplierIds.indexOf(id) !== i)) throw errors.validation("A supplier is chosen twice. Combine its items into one group.");

    const items = new Map();
    for (const itemId of itemIds) {
      const item = await masterRepository.getItem(itemId, conn);
      if (!item || item.campusId !== Number(actor.activeCampusId)) throw errors.validation("An item on the list was not found.");
      if (!item.isActive) throw errors.validation(`${item.name} is no longer in use. Remove it from the list.`);
      items.set(item.id, item);
    }

    // A group without a supplier is refused as a whole, naming its items (nothing is guessed).
    const unassigned = data.groups.filter((g) => g.supplierId === null).flatMap((g) => g.lines.map((l) => items.get(l.itemId).name));
    if (unassigned.length > 0) throw errors.validation(`Choose a supplier for: ${unassigned.join(", ")}.`);

    const lastCosts = await purchaseOrderRepository.lastCostsByItem(actor.activeCampusId, conn);
    const today = todayInClinic();
    const orders = [];
    for (const group of data.groups) {
      const supplier = await masterRepository.getSupplier(group.supplierId, conn);
      if (!supplier || supplier.campusId !== Number(actor.activeCampusId)) throw errors.validation("Choose a supplier that exists.");
      if (!supplier.isActive) throw errors.validation(`${supplier.name} is no longer in use. Choose another supplier.`);

      const lines = group.lines.map((l) => {
        const item = items.get(l.itemId);
        const unitCost = lastCosts.get(item.id);
        if (!unitCost) throw errors.validation(`Enter the rate for ${item.name}: it has not been bought before.`);
        if (!item.defaultGstRate) throw errors.validation(`Set the GST rate of ${item.name} in the item master first.`);
        return { itemId: item.id, quantity: l.quantity, unitCost, discountPercent: "0", gstRate: item.defaultGstRate };
      });

      const po = savePoSchema.parse({
        intent: "DRAFT",
        poType: "REORDER",
        supplierId: supplier.id,
        departmentId: data.departmentId,
        poDate: today,
        expectedDate: null,
        notes: null,
        lines,
        requestId: groupRequestId(data.requestId, supplier.id),
      });
      // A refusal inside (no state code, store not mapped, retired GST rate) throws and the whole transaction is undone.
      const made = await createPurchaseOrderIn(conn, actor, po);
      orders.push({ id: made.id, poNo: made.poNo, supplierName: supplier.name, lineCount: lines.length });
    }
    return { orders };
  });
}

export const reorderService = {
  // The items below their reorder level in a store mapped to Purchase (default: Purchase's default store).
  async suggestions(actor, input = {}) {
    await requirePermission(actor, "PUR.REORDER.ADD");
    const { departmentId: requested } = suggestionsSchema.parse(input ?? {});
    const departmentId = await storeMapService.resolveDepartment(undefined, actor, "PURCHASE", requested ?? null);
    const [stores, found, lastCosts] = await Promise.all([
      storeMapRepository.listModuleStores(actor.activeCampusId, "PURCHASE"),
      reorderRepository.listBelowLevel(actor.activeCampusId, departmentId),
      purchaseOrderRepository.lastCostsByItem(actor.activeCampusId),
    ]);
    const store = stores.find((s) => s.departmentId === departmentId);
    const rows = [];
    for (const r of found) {
      const shortfall = reorderShortfall({ reorderLevel: r.reorderLevel, onHand: r.onHand, openOrdered: r.openOrdered });
      if (shortfall <= 0) continue;
      rows.push({
        itemId: r.itemId,
        code: r.code,
        name: r.name,
        unit: r.unit,
        onHand: r.onHand,
        openOrdered: r.openOrdered,
        reorderLevel: r.reorderLevel,
        shortfall,
        suggestedQuantity: suggestedQuantity({ shortfall, reorderQuantity: r.reorderQuantity }),
        preferredSupplier: r.preferredSupplierId ? { id: r.preferredSupplierId, name: r.preferredSupplierName } : null,
        lastCost: lastCosts.get(r.itemId) ?? null,
        defaultGstRate: r.defaultGstRate,
        hsnCode: r.hsnCode,
      });
    }
    return { store: { id: departmentId, name: store?.departmentName ?? null }, rows };
  },

  // One DRAFT reorder purchase order per supplier group, in one transaction. Needs the right to use the reorder list and the right to make orders.
  async createDrafts(actor, input) {
    await requirePermission(actor, "PUR.REORDER.ADD");
    await requirePermission(actor, "PUR.PO.ADD");
    const data = reorderCreateSchema.parse(input);
    try {
      return await createAll(actor, data);
    } catch (error) {
      // Two submits of one form racing: the other wrote first (the whole transaction here was undone), so report its orders.
      if (isDuplicateEntryError(error)) {
        const orders = [];
        for (const group of data.groups) {
          const existing = group.supplierId ? await purchaseOrderRepository.findPoByRequestId(actor.activeCampusId, groupRequestId(data.requestId, group.supplierId)) : null;
          if (!existing) throw errors.conflict("A number was just used. Try again.");
          orders.push({ id: existing.id, poNo: existing.poNo, supplierName: existing.supplierName, lineCount: group.lines.length });
        }
        return { orders };
      }
      throw error;
    }
  },
};
