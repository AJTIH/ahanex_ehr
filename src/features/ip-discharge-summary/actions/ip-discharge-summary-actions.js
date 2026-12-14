"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { ipDischargeSummaryService } from "@/features/ip-discharge-summary/services/ipDischargeSummaryService";

const refresh = (admissionId) => {
  revalidatePath("/ip/discharge-summary");
  revalidatePath("/ip/discharges");
  if (admissionId) revalidatePath(`/ip/admissions/${admissionId}/discharge`);
};

export async function saveSummaryAction(admissionId, data) {
  return runAction(async (actor) => {
    const result = await ipDischargeSummaryService.save(actor, admissionId, data);
    refresh(admissionId);
    return result;
  });
}

export async function approveSummaryAction(admissionId) {
  return runAction(async (actor) => {
    const result = await ipDischargeSummaryService.approve(actor, admissionId);
    refresh(admissionId);
    return result;
  });
}
