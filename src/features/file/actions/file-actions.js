"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { fileService } from "@/features/file/services/fileService";
import { fileSettingsService } from "@/features/file/services/fileSettingsService";

// Uploads and downloads go through /api/files/* (streaming); only the small mutations live here.
// Each action: authenticate -> exactly one service call -> revalidate.

export async function deleteFileAction(id) {
  return runAction(async (actor) => {
    await fileService.remove(actor, id);
    revalidatePath("/settings/file-storage");
    return { ok: true };
  });
}

export async function saveFileActionsAction(data) {
  return runAction(async (actor) => {
    const result = await fileSettingsService.saveActions(actor, data);
    revalidatePath("/settings/file-storage");
    return result;
  });
}

export async function saveFileLocationAction(data) {
  return runAction(async (actor) => {
    const result = await fileSettingsService.saveLocation(actor, data);
    revalidatePath("/settings/file-storage");
    return result;
  });
}

// Never saves: a real write/read/delete round trip against the values typed into the form.
export async function testFileLocationAction(data) {
  return runAction((actor) => fileSettingsService.testLocation(actor, data));
}
