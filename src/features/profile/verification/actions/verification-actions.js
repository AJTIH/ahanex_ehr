"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { verificationService } from "@/features/profile/verification/services/verificationService";

export async function verifyProfileAction(data) {
  return runAction(async (actor) => {
    const result = await verificationService.verify(actor, data);
    revalidatePath("/hr/verification");
    return result;
  });
}
