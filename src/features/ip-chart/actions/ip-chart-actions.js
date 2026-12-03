"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { ipChartService } from "@/features/ip-chart/services/ipChartService";

// One service call each; the service checks the section's right, validates, saves in one transaction and audits.

export async function addChartEntryAction(admissionId, sectionKey, data) {
  return runAction(async (actor) => {
    const result = await ipChartService.add(actor, admissionId, sectionKey, data);
    revalidatePath(`/ip/admissions/${admissionId}/chart`);
    return result;
  });
}

export async function closeChartEntryAction(admissionId, sectionKey, entryId, data) {
  return runAction(async (actor) => {
    const result = await ipChartService.close(actor, admissionId, sectionKey, entryId, data);
    revalidatePath(`/ip/admissions/${admissionId}/chart`);
    return result;
  });
}
