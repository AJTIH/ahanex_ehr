"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { signatureService } from "@/features/approval/services/signatureService";

export async function setSignatureAction(userId, data) {
  return runAction(async (actor) => {
    const result = await signatureService.set(actor, userId, data);
    revalidatePath("/approval-signatures");
    return result;
  });
}

export async function openSignatureAction(userId) {
  return runAction((actor) => signatureService.requestAccess(actor, userId));
}
