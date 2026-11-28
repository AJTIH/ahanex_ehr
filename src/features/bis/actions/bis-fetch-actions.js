"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { bisFetchService } from "@/features/bis/services/bisFetchService";

// Each action: authenticate -> exactly one service call (which checks the permission) -> revalidate.

const PAGE = "/settings/bis-fetch";

export async function requestBisFetchAction(data) {
  return runAction(async (actor) => {
    const result = await bisFetchService.requestRun(actor, data);
    revalidatePath(PAGE);
    return result;
  });
}

export async function cancelBisFetchRunAction(runId) {
  return runAction(async (actor) => {
    await bisFetchService.cancelRun(actor, runId);
    revalidatePath(PAGE);
    return { ok: true };
  });
}

export async function saveBisFetchSettingsAction(data) {
  return runAction(async (actor) => {
    await bisFetchService.saveSettings(actor, data);
    revalidatePath(PAGE);
    return { ok: true };
  });
}

export async function getBisFetchLogsAction(runId) {
  return runAction((actor) => bisFetchService.getRunLogs(actor, runId));
}
