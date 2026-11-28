"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { leaveOpeningBulkService } from "@/features/leave-balance/services/leaveOpeningBulkService";

function refresh() {
  revalidatePath("/hr/leave/balances", "layout"); // the balances list and every employee page under it
  revalidatePath("/hr/leave/opening");
}

// The cells typed on the Opening balances grid. Returns { saved, skipped, failed, failures }.
export async function saveOpeningBalancesAction(data) {
  return runAction(async (actor) => {
    const result = await leaveOpeningBulkService.saveBulk(actor, data);
    refresh();
    return result;
  });
}

// The `valid` rows of an Excel preview. Every row is checked again on the server.
export async function confirmOpeningImportAction(data) {
  return runAction(async (actor) => {
    const result = await leaveOpeningBulkService.confirmImport(actor, data);
    refresh();
    return result;
  });
}
