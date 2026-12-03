"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { ipMedicineService } from "@/features/ip-medicine/services/ipMedicineService";

// One service call each; the service checks the permission, validates, saves in one transaction and audits.

const refresh = (admissionId = null) => {
  revalidatePath("/ip/medicines");
  if (admissionId) revalidatePath(`/ip/admissions/${admissionId}/medicines`);
};

export async function orderMedicineAction(data) {
  return runAction(async (actor) => {
    const result = await ipMedicineService.order(actor, data);
    refresh(data?.admissionId);
    return result;
  });
}

export async function stopMedicineOrderAction(admissionId, orderId, data) {
  return runAction(async (actor) => {
    const result = await ipMedicineService.stop(actor, orderId, data);
    refresh(admissionId);
    return result;
  });
}

export async function administerDoseAction(admissionId, doseId, data) {
  return runAction(async (actor) => {
    const result = await ipMedicineService.administer(actor, doseId, data);
    refresh(admissionId);
    return result;
  });
}

export async function giveAsNeededDoseAction(admissionId, orderId, data) {
  return runAction(async (actor) => {
    const result = await ipMedicineService.giveAsNeeded(actor, orderId, data);
    refresh(admissionId);
    return result;
  });
}

export async function issueMedicineAction(data) {
  return runAction(async (actor) => {
    const result = await ipMedicineService.issue(actor, data);
    refresh(data?.admissionId);
    revalidatePath("/clinic/inventory/stock");
    return result;
  });
}

export async function returnMedicineAction(admissionId, issueId, data) {
  return runAction(async (actor) => {
    const result = await ipMedicineService.returnIssue(actor, issueId, data);
    refresh(admissionId);
    revalidatePath("/clinic/inventory/stock");
    return result;
  });
}
