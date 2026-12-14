"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { ipDischargeEntryService } from "@/features/ip-discharge-entry/services/ipDischargeEntryService";

// One service call each; the service checks the permission, validates, saves in one transaction and audits.
const refresh = () => {
  revalidatePath("/ip/discharges");
  revalidatePath("/ip/discharge-summary");
  revalidatePath("/ip/discharge-billing");
  revalidatePath("/ip/admissions");
  revalidatePath("/ip/beds");
};

export async function cancelPendingAction(admissionId, data) {
  return runAction(async (actor) => {
    const result = await ipDischargeEntryService.cancelPending(actor, admissionId, data);
    refresh();
    return result;
  });
}

export async function cancelAllPendingAction(admissionId, data) {
  return runAction(async (actor) => {
    const result = await ipDischargeEntryService.cancelAllPending(actor, admissionId, data);
    refresh();
    return result;
  });
}

export async function enterDischargeAction(admissionId, data) {
  return runAction(async (actor) => {
    const result = await ipDischargeEntryService.enter(actor, admissionId, data);
    refresh();
    return result;
  });
}

export async function reverseDischargeAction(admissionId, data) {
  return runAction(async (actor) => {
    const result = await ipDischargeEntryService.reverse(actor, admissionId, data);
    refresh();
    return result;
  });
}

// For the modal: what stands against the patient now.
export async function pendingRequestsAction(admissionId) {
  return runAction((actor) => ipDischargeEntryService.pending(actor, admissionId));
}
