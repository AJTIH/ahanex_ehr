"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { pharmacyService } from "@/features/pharmacy/services/pharmacyService";

// One service call each; the service checks the permission, validates, saves in one transaction (stock included) and audits.
const PAGE = "/clinic/pharmacy/sales";
const stockPages = () => {
  revalidatePath(PAGE);
  revalidatePath("/clinic/inventory/stock");
  revalidatePath("/clinic/inventory/ledger");
};

export async function createSaleAction(data) {
  return runAction(async (actor) => {
    const result = await pharmacyService.create(actor, data);
    stockPages();
    return result;
  });
}

export async function addSalePaymentsAction(saleId, data) {
  return runAction(async (actor) => {
    const result = await pharmacyService.addPayments(actor, saleId, data);
    revalidatePath(PAGE);
    return result;
  });
}

export async function cancelSaleAction(saleId, data) {
  return runAction(async (actor) => {
    const result = await pharmacyService.cancel(actor, saleId, data);
    stockPages();
    return result;
  });
}

export async function refundSaleAction(saleId, data) {
  return runAction(async (actor) => {
    const result = await pharmacyService.refund(actor, saleId, data);
    revalidatePath(PAGE);
    return result;
  });
}

// The prescriptions of a patient that can still be dispensed (read only, audited by the service).
export async function prescriptionsForPatientAction(patientId) {
  return runAction((actor) => pharmacyService.prescriptions(actor, patientId));
}
