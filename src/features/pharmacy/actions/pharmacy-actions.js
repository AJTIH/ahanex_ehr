"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { pharmacyService } from "@/features/pharmacy/services/pharmacyService";
import { pharmacySaleReturnService } from "@/features/pharmacy/services/pharmacySaleReturnService";
import { paths } from "@/features/pharmacy/constants/pharmacy-constants";

// One service call each; the service checks the permission, validates, saves in one transaction (stock included) and audits.
const PAGE = paths.sales;
const stockPages = () => {
  revalidatePath(PAGE);
  revalidatePath("/clinic/inventory/stock");
  revalidatePath("/clinic/inventory/ledger");
  revalidatePath("/clinic/inventory/department-stock");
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

// A saved sale loaded back into the sale screen to edit (saving it cancels it, puts its stock back and issues a new sale).
export async function getSaleForEditAction(saleId) {
  return runAction((actor) => pharmacyService.getForEdit(actor, saleId));
}

// Saved sales: a date range, a search text, a status and a page.
export async function searchSalesAction(filters) {
  return runAction((actor) => pharmacyService.search(actor, filters));
}

// The collections page: sales with money to collect or to pay out, by a date range, a search text, a kind and a page.
export async function searchPharmacyCollectionsAction(filters) {
  return runAction((actor) => pharmacyService.collections(actor, filters));
}

// A sale return (credit note): the stock goes back into the sale's store and the sale's money figures change, so the returns list, the sales
// pages and the stock pages (stock, ledger, stock by department) are refreshed.
export async function savePharmacySaleReturnAction(data) {
  return runAction(async (actor) => {
    const result = await pharmacySaleReturnService.save(actor, data);
    revalidatePath(paths.returns);
    revalidatePath(paths.sales);
    stockPages();
    return result;
  });
}
