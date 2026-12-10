"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { ipServiceService } from "@/features/ip-service/services/ipServiceService";

// One service call each; the service checks the permission, validates, saves in one transaction and audits.

const refresh = (admissionId = null) => {
  revalidatePath("/ip/services");
  if (admissionId) revalidatePath(`/ip/admissions/${admissionId}/services`);
};

export async function orderServiceAction(data) {
  return runAction(async (actor) => {
    const result = await ipServiceService.order(actor, data);
    refresh(data?.admissionId);
    return result;
  });
}

export async function cancelServiceOrderAction(admissionId, orderId, data) {
  return runAction(async (actor) => {
    const result = await ipServiceService.cancelOrder(actor, orderId, data);
    refresh(admissionId);
    return result;
  });
}

export async function enterServiceBatchAction(admissionId, data) {
  return runAction(async (actor) => {
    const result = await ipServiceService.enterBatch(actor, admissionId, data);
    refresh(admissionId);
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

export async function updateServicePolicyAction(data) {
  return runAction(async (actor) => {
    const result = await ipServiceService.updateSettings(actor, data);
    refresh();
    return result;
  });
}
