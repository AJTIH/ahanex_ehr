"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { docStepUpService } from "@/features/document/services/docStepUpService";

// The Document one-time-code gate. Each action: authenticate -> exactly one service call.

export async function sendDocOtpAction(data = {}) {
  return runAction((actor) => docStepUpService.send(actor, { purpose: data.purpose, fileId: data.fileId }));
}

export async function unlockDocAction(data) {
  return runAction(async (actor) => {
    const result = await docStepUpService.unlock(actor, data);
    revalidatePath("/doc", "layout");
    return result;
  });
}

export async function lockDocAction() {
  return runAction(async (actor) => {
    const result = await docStepUpService.lock(actor);
    revalidatePath("/doc", "layout");
    return result;
  });
}

export async function verifyDocFileOtpAction(data) {
  return runAction((actor) => docStepUpService.verifyFileCode(actor, data));
}

// What the per-file code prompt shows (masked number, cooldown). Read-only; nothing is sent.
export async function describeDocFileOtpAction(fileId) {
  return runAction((actor) => docStepUpService.describe(actor, { purpose: "DOC_FILE", fileId }));
}
