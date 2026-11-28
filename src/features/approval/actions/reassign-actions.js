"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { reassignService } from "@/features/approval/services/reassignService";
import { executionService } from "@/features/approval/services/executionService";

export async function assignHeldStageAction(stageId, userIds) {
  return runAction(async (actor) => {
    await reassignService.assign(actor, stageId, userIds);
    revalidatePath("/approval-reassignments");
    revalidatePath("/approvals");
    return { ok: true };
  });
}

// "Run again" on the Approval failures screen.
export async function retryExecutionAction(executionId) {
  return runAction(async (actor) => {
    const result = await executionService.retry(actor, executionId);
    revalidatePath("/approval-executions");
    return result;
  });
}
