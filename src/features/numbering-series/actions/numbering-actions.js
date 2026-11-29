"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { numberingService } from "@/features/numbering-series/services/numberingService";

export async function updateNumberingPrefixAction(documentType, data) {
  return runAction(async (actor) => {
    await numberingService.updatePrefix(actor, documentType, data);
    revalidatePath("/clinic/masters/numbering");
    return { ok: true };
  });
}
