"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { leaveCreditService } from "@/features/leave-balance/services/leaveCreditService";

const PROCESS = "/hr/leave/process";
const BALANCES = "/hr/leave/balances";

// Reads only: nothing to revalidate.
export async function previewLeaveCreditsAction(data) {
  return runAction((actor) => leaveCreditService.preview(actor, data));
}

export async function postLeaveCreditsAction(data) {
  return runAction(async (actor) => {
    const result = await leaveCreditService.post(actor, data);
    revalidatePath(PROCESS);
    revalidatePath(BALANCES, "layout"); // the list and every employee page under it
    return result;
  });
}
