"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { seniorityLevelService } from "@/features/seniority-level/services/seniorityLevelService";

export async function createSeniorityLevelAction(data) {
  return runAction(async (actor) => {
    const result = await seniorityLevelService.create(actor, data);
    revalidatePath("/settings/hrm/seniority");
    return result;
  });
}

export async function updateSeniorityLevelAction(id, data) {
  return runAction(async (actor) => {
    await seniorityLevelService.update(actor, id, data);
    revalidatePath("/settings/hrm/seniority");
    revalidatePath("/designations");
    return { ok: true };
  });
}
