"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { hrPolicyService } from "@/features/hr-policy/services/hrPolicyService";

export async function saveHrPolicyAction(data) {
  return runAction(async (actor) => {
    const result = await hrPolicyService.save(actor, data);
    revalidatePath("/settings/hrm/policy");
    return result;
  });
}
