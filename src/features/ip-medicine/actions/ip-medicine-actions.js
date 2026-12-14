"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { ipMedicineService } from "@/features/ip-medicine/services/ipMedicineService";

// One service call each; the service checks the permission, validates, saves in one transaction and audits.

const refresh = (admissionId) => {
  revalidatePath("/ip/medicines");
  revalidatePath("/clinic/inventory/stock");
  if (admissionId) revalidatePath(`/ip/admission-list/${admissionId}`);
};

export async function issueMedicineAction(data) {
  return runAction(async (actor) => {
    const result = await ipMedicineService.issue(actor, data);
    refresh(data?.admissionId);
    return result;
  });
}

export async function returnMedicineAction(admissionId, issueId, data) {
  return runAction(async (actor) => {
    const result = await ipMedicineService.returnIssue(actor, issueId, data);
    refresh(admissionId);
    return result;
  });
}
