"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { ipServiceService } from "@/features/ip-service/services/ipServiceService";

// One service call each; the service checks the permission, validates, saves in one transaction and audits.

const refresh = (admissionId = null) => {
  revalidatePath("/ip/services");
  if (admissionId) revalidatePath(`/ip/admissions/${admissionId}/services`);
};

export async function enterServiceBatchAction(admissionId, data) {
  return runAction(async (actor) => {
    const result = await ipServiceService.enterBatch(actor, admissionId, data);
    refresh(admissionId);
    return result;
  });
}

export async function loadServiceEntryAction(batchId) {
  return runAction((actor) => ipServiceService.entryForEdit(actor, batchId));
}

export async function searchServiceAdmissionsAction(text) {
  return runAction((actor) => ipServiceService.searchAdmissions(actor, text));
}

export async function cancelServiceBatchAction(batchId, data) {
  return runAction(async (actor) => {
    const result = await ipServiceService.cancelBatch(actor, batchId, data);
    refresh(result.admissionId);
    return result;
  });
}

export async function performServiceAction(data) {
  return runAction(async (actor) => {
    const result = await ipServiceService.perform(actor, data);
    refresh(data?.admissionId);
    return result;
  });
}

export async function cancelServiceEntryAction(admissionId, entryId, data) {
  return runAction(async (actor) => {
    const result = await ipServiceService.cancelEntry(actor, entryId, data);
    refresh(admissionId);
    return result;
  });
}

export async function discountServiceEntryAction(admissionId, entryId, data) {
  return runAction(async (actor) => {
    const result = await ipServiceService.discount(actor, entryId, data);
    refresh(admissionId);
    return result;
  });
}
