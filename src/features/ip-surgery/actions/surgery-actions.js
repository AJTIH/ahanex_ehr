"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { ipServiceService } from "@/features/ip-service/services/ipServiceService";
import { surgeryService } from "@/features/ip-surgery/services/surgeryService";

// One service call each; the service checks the permission, validates, saves in one transaction and audits.

const refreshMaster = () => revalidatePath("/settings/ip/surgeries");

export async function createSurgeryAction(data) {
  return runAction(async (actor) => {
    const result = await surgeryService.create(actor, data);
    refreshMaster();
    return result;
  });
}

export async function updateSurgeryAction(id, data) {
  return runAction(async (actor) => {
    const result = await surgeryService.update(actor, id, data);
    refreshMaster();
    return result;
  });
}

export async function setSurgeryActiveAction(id, isActive) {
  return runAction(async (actor) => {
    const result = await surgeryService.setActive(actor, id, isActive);
    refreshMaster();
    return result;
  });
}

export async function enterSurgeryAction(admissionId, data) {
  return runAction(async (actor) => {
    const result = await ipServiceService.enterSurgery(actor, admissionId, data);
    revalidatePath("/ip/surgeries");
    revalidatePath(`/ip/admission-list/${admissionId}`);
    return result;
  });
}

export async function cancelSurgeryAction(admissionId, batchId, data) {
  return runAction(async (actor) => {
    const result = await ipServiceService.cancelSurgery(actor, batchId, data);
    revalidatePath("/ip/surgeries");
    revalidatePath(`/ip/admission-list/${admissionId}`);
    return result;
  });
}
