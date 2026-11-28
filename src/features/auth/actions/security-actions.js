"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { appSettingsService } from "@/features/auth/services/appSettingsService";

// Each action: authenticate -> exactly one service call -> revalidate.

export async function saveDocUnlockMinutesAction(data) {
  return runAction(async (actor) => {
    const result = await appSettingsService.saveDocUnlockMinutes(actor, data);
    revalidatePath("/settings/security");
    return result;
  });
}
