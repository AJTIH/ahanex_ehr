"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { gstRateService } from "@/features/gst-rate/services/gstRateService";
import { GST_RATES_PATH } from "@/features/gst-rate/constants/gst-rate-constants";
import { paths } from "@/features/inventory/constants/inventory-constants";

// One service call each; the service checks the permission, validates, writes and audits in one transaction.
// The receipt screen and the item form list the rates in force, so they are refreshed too.

export async function createGstRateAction(data) {
  return runAction(async (actor) => {
    const result = await gstRateService.create(actor, data);
    revalidatePath(GST_RATES_PATH);
    revalidatePath(paths.receipts);
    return result;
  });
}

export async function updateGstRateAction(id, data) {
  return runAction(async (actor) => {
    await gstRateService.update(actor, id, data);
    revalidatePath(GST_RATES_PATH);
    revalidatePath(paths.receipts);
    return { ok: true };
  });
}

export async function deactivateGstRateAction(id) {
  return runAction(async (actor) => {
    await gstRateService.deactivate(actor, id);
    revalidatePath(GST_RATES_PATH);
    revalidatePath(paths.receipts);
    return { ok: true };
  });
}
