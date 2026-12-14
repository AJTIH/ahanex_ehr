"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { ipInvestigationService } from "@/features/ip-investigation/services/ipInvestigationService";

// One service call each; the service checks the permission, validates, saves in one transaction and audits.
const refresh = (admissionId) => {
  revalidatePath("/ip/investigations");
  if (admissionId) revalidatePath(`/ip/admission-list/${admissionId}`);
};

export async function billInvestigationsAction(data) {
  return runAction(async (actor) => {
    const result = await ipInvestigationService.bill(actor, data);
    refresh(data?.admissionId);
    return result;
  });
}

// A test still waiting is billed now.
export async function collectInvestigationAction(orderId, data) {
  return runAction(async (actor) => {
    const result = await ipInvestigationService.collect(actor, orderId, data);
    refresh(result.admissionId);
    return result;
  });
}

export async function cancelInvestigationAction(orderId, data) {
  return runAction(async (actor) => {
    const result = await ipInvestigationService.cancel(actor, orderId, data);
    refresh(result.admissionId);
    return result;
  });
}
