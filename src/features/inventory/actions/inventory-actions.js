"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { itemService } from "@/features/inventory/services/itemService";
import { supplierService } from "@/features/inventory/services/supplierService";
import { receiptService } from "@/features/inventory/services/receiptService";
import { stockService } from "@/features/inventory/services/stockService";
import { paths } from "@/features/inventory/constants/inventory-constants";

// One service call each; the service checks the permission, validates, writes and audits in one transaction.

export async function createItemAction(data) {
  return runAction(async (actor) => {
    const result = await itemService.create(actor, data);
    revalidatePath(paths.items);
    return result;
  });
}

export async function updateItemAction(id, data) {
  return runAction(async (actor) => {
    await itemService.update(actor, id, data);
    revalidatePath(paths.items);
    revalidatePath(paths.stock);
    return { ok: true };
  });
}

export async function deactivateItemAction(id) {
  return runAction(async (actor) => {
    await itemService.deactivate(actor, id);
    revalidatePath(paths.items);
    return { ok: true };
  });
}

export async function createSupplierAction(data) {
  return runAction(async (actor) => {
    const result = await supplierService.create(actor, data);
    revalidatePath(paths.suppliers);
    return result;
  });
}

export async function updateSupplierAction(id, data) {
  return runAction(async (actor) => {
    await supplierService.update(actor, id, data);
    revalidatePath(paths.suppliers);
    return { ok: true };
  });
}

export async function deactivateSupplierAction(id) {
  return runAction(async (actor) => {
    await supplierService.deactivate(actor, id);
    revalidatePath(paths.suppliers);
    return { ok: true };
  });
}

export async function receiveStockAction(data) {
  return runAction(async (actor) => {
    const result = await receiptService.receive(actor, data);
    revalidatePath(paths.receipts);
    revalidatePath(paths.stock);
    revalidatePath(paths.ledger);
    return result;
  });
}

export async function moveStockAction(data) {
  return runAction(async (actor) => {
    const result = await stockService.move(actor, data);
    revalidatePath(paths.stock);
    revalidatePath(paths.ledger);
    return result;
  });
}
