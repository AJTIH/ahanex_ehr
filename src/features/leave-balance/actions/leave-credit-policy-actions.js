"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { leaveCreditPolicyService } from "@/features/leave-balance/services/leaveCreditPolicyService";

export async function saveLeaveCreditPolicyAction(data) {
  return runAction(async (actor) => {
    const result = await leaveCreditPolicyService.save(actor, data);
    revalidatePath("/settings/hrm/leave-policy");
    return result;
  });
}
