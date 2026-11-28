"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { delegationService } from "@/features/approval/services/delegationService";

export async function createDelegationAction(data) {
  return runAction(async (actor) => {
    const result = await delegationService.create(actor, data);
    revalidatePath("/approval-delegations");
    revalidatePath("/approvals");
    return result;
  });
}

export async function endDelegationAction(id) {
  return runAction(async (actor) => {
    await delegationService.end(actor, id);
    revalidatePath("/approval-delegations");
    revalidatePath("/approvals");
    return { ok: true };
  });
}
