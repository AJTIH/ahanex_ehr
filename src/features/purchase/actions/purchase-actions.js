"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { purchaseOrderService } from "@/features/purchase/services/purchaseOrderService";
import { goodsReceiptService } from "@/features/purchase/services/goodsReceiptService";
import { reorderService } from "@/features/purchase/services/reorderService";
import { purchaseReturnService } from "@/features/purchase/services/purchaseReturnService";
import { stockTransferService } from "@/features/purchase/services/stockTransferService";
import { paths } from "@/features/purchase/constants/purchase-constants";
import { paths as inventoryPaths } from "@/features/inventory/constants/inventory-constants";

// One service call each; the service checks the permission, validates, writes and audits in one transaction.

export async function savePurchaseOrderAction(data) {
  return runAction(async (actor) => {
    const result = await purchaseOrderService.save(actor, data);
    revalidatePath(paths.orders);
    return result;
  });
}

export async function updatePurchaseOrderAction(id, data) {
  return runAction(async (actor) => {
    const result = await purchaseOrderService.update(actor, id, data);
    revalidatePath(paths.orders);
    return result;
  });
}

export async function issuePurchaseOrderAction(id) {
  return runAction(async (actor) => {
    const result = await purchaseOrderService.issue(actor, id);
    revalidatePath(paths.orders);
    return result;
  });
}

export async function cancelPurchaseOrderAction(id, data) {
  return runAction(async (actor) => {
    const result = await purchaseOrderService.cancel(actor, id, data);
    revalidatePath(paths.orders);
    return result;
  });
}

export async function closePurchaseOrderAction(id, data) {
  return runAction(async (actor) => {
    const result = await purchaseOrderService.close(actor, id, data);
    revalidatePath(paths.orders);
    return result;
  });
}

// One draft purchase order per supplier from the reorder list.
export async function createReorderPurchaseOrdersAction(data) {
  return runAction(async (actor) => {
    const result = await reorderService.createDrafts(actor, data);
    revalidatePath(paths.orders);
    revalidatePath(paths.reorder);
    return result;
  });
}

// A goods receipt (against a PO or direct): stock, the ledger and the PO's received quantity change, so their pages are refreshed.
export async function receiveGoodsAction(data) {
  return runAction(async (actor) => {
    const result = await goodsReceiptService.receive(actor, data);
    revalidatePath(paths.receipts);
    revalidatePath(paths.orders);
    revalidatePath(inventoryPaths.stock);
    revalidatePath(inventoryPaths.ledger);
    revalidatePath(inventoryPaths.receipts);
    return result;
  });
}

// A purchase return (debit note): stock leaves the receipt's store, so the stock pages are refreshed with the returns list.
export async function savePurchaseReturnAction(data) {
  return runAction(async (actor) => {
    const result = await purchaseReturnService.save(actor, data);
    revalidatePath(paths.returns);
    revalidatePath(inventoryPaths.stock);
    revalidatePath(inventoryPaths.ledger);
    return result;
  });
}

// A stock transfer between two stores: both stores' stock changes, so the stock pages are refreshed with the transfers list.
export async function saveStockTransferAction(data) {
  return runAction(async (actor) => {
    const result = await stockTransferService.save(actor, data);
    revalidatePath(paths.transfers);
    revalidatePath(inventoryPaths.stock);
    revalidatePath(inventoryPaths.ledger);
    return result;
  });
}
