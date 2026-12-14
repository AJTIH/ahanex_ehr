"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { ipCreditCollectionService } from "@/features/ip-credit-collection/services/ipCreditCollectionService";

export async function collectCreditAction(admissionId, data) {
  return runAction(async (actor) => {
    const result = await ipCreditCollectionService.collect(actor, admissionId, data);
    revalidatePath("/ip/receipt-collection");
    revalidatePath("/ip/discharge-billing");
    revalidatePath("/ip/discharges");
    return result;
  });
}
