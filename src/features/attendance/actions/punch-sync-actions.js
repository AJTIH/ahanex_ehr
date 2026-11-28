"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { punchSyncService } from "@/features/attendance/services/punchSyncService";
import { SYNC_PAGE_PATH } from "@/features/attendance/constants/attendance-constants";

// Server Actions of the Punch sync page: thin controllers (authenticate, call the service, refresh the page). The service decides the rights.

export async function savePunchSyncSettingsAction(data) {
  return runAction(async (actor) => {
    const result = await punchSyncService.saveSettings(actor, data);
    revalidatePath(SYNC_PAGE_PATH);
    return result;
  });
}

export async function requestPunchRunAction() {
  return runAction(async (actor) => {
    const result = await punchSyncService.requestRun(actor);
    revalidatePath(SYNC_PAGE_PATH);
    return result;
  });
}

export async function setTerminalCountsAction(data) {
  return runAction(async (actor) => {
    const result = await punchSyncService.setTerminalCounts(actor, data);
    revalidatePath(SYNC_PAGE_PATH);
    return result;
  });
}
