"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { settingService } from "@/features/consultation-setting/services/settingService";

const PATH = "/settings/clinic/consultation";

export async function addSessionAction(data) {
  return runAction(async (actor) => {
    const result = await settingService.addSession(actor, data);
    revalidatePath(PATH);
    return result;
  });
}

export async function updateSessionAction(id, data) {
  return runAction(async (actor) => {
    const result = await settingService.updateSession(actor, id, data);
    revalidatePath(PATH);
    return result;
  });
}

export async function saveScheduleAction(data) {
  return runAction(async (actor) => {
    const result = await settingService.saveSchedule(actor, data);
    revalidatePath(PATH);
    return result;
  });
}

export async function updateSettingsAction(data) {
  return runAction(async (actor) => {
    await settingService.updateSettings(actor, data);
    revalidatePath(PATH);
    return { ok: true };
  });
}
