"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { ipAdvanceService } from "@/features/ip-advance/services/ipAdvanceService";

// One service call each; the service checks the permission, validates, saves in one transaction and audits.

const refresh = () => {
  revalidatePath("/ip/advances");
  revalidatePath("/ip/billing");
};

export async function takeAdvanceAction(admissionId, data) {
  return runAction(async (actor) => {
    const result = await ipAdvanceService.take(actor, admissionId, data);
    refresh();
    return result;
  });
}

export async function cancelAdvanceAction(advanceId, data) {
  return runAction(async (actor) => {
    const result = await ipAdvanceService.cancel(actor, advanceId, data);
    refresh();
    return result;
  });
}
