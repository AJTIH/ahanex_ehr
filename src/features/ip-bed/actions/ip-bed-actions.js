"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { ipBedService } from "@/features/ip-bed/services/ipBedService";

// One service call each; the service checks the permission, validates, saves in one transaction and audits.

const refresh = (admissionId = null) => {
  revalidatePath("/ip/beds");
  revalidatePath("/settings/ip/beds");
  revalidatePath("/ip/admissions");
  revalidatePath("/ip");
  if (admissionId) revalidatePath(`/ip/admissions/${admissionId}`);
};

export async function addBedAction(data) {
  return runAction(async (actor) => {
    const result = await ipBedService.addBed(actor, data);
    refresh();
    return result;
  });
}

export async function updateBedAction(id, data) {
  return runAction(async (actor) => {
    const result = await ipBedService.updateBed(actor, id, data);
    refresh();
    return result;
  });
}

export async function setBedStatusAction(id, data) {
  return runAction(async (actor) => {
    const result = await ipBedService.setStatus(actor, id, data);
    refresh();
    return result;
  });
}

export async function allocateBedAction(data) {
  return runAction(async (actor) => {
    const result = await ipBedService.allocate(actor, data);
    refresh(data?.admissionId);
    return result;
  });
}

export async function transferBedAction(data) {
  return runAction(async (actor) => {
    const result = await ipBedService.transfer(actor, data);
    refresh(data?.admissionId);
    return result;
  });
}

// The pickers of the Allocate and Transfer dialogs.
export async function allocationChoicesAction() {
  return runAction(async (actor) => {
    const [beds, admissions] = await Promise.all([ipBedService.availableBeds(actor), ipBedService.admissionsWithoutBed(actor)]);
    return { beds, admissions };
  });
}
