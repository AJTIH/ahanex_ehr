"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { ipDischargeBillService } from "@/features/ip-discharge-bill/services/ipDischargeBillService";
import { paths } from "@/features/ip-discharge-bill/constants/discharge-bill-constants";

// One service call; the service checks the permissions, validates, saves in one transaction and audits.
export async function saveDischargeBillAction(admissionId, data) {
  return runAction(async (actor) => {
    // Also after a refusal: a changed charge must show when the screen is read again.
    try {
      return await ipDischargeBillService.save(actor, admissionId, data);
    } finally {
      revalidatePath(paths.home);
      revalidatePath("/ip/billing");
      revalidatePath(`/ip/admissions/${admissionId}/bill`);
      revalidatePath(`/ip/admissions/${admissionId}/discharge`);
    }
  });
}
