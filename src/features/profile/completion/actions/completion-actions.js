"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { completionFieldService } from "@/features/profile/completion/services/completionFieldService";

export async function setCompletionFieldAction(data) {
  return runAction(async (actor) => {
    const result = await completionFieldService.setLevel(actor, data);
    revalidatePath("/settings/hrm/completion");
    revalidatePath("/hr");
    revalidatePath("/hr/verification");
    return result;
  });
}

export async function setDueDaysAction(data) {
  return runAction(async (actor) => {
    const result = await completionFieldService.setDueDays(actor, data);
    revalidatePath("/settings/hrm/completion");
    revalidatePath("/hr/verification");
    return result;
  });
}
