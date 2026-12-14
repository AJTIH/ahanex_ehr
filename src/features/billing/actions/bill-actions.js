"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { patientService } from "@/features/patient/services/patientService";
import { billService } from "@/features/billing/services/billService";

// One service call each; the service checks the permission, validates, saves in one transaction and audits.

export async function createBillAction(data) {
  return runAction(async (actor) => {
    const result = await billService.create(actor, data);
    revalidatePath("/clinic/billing");
    return result;
  });
}

// More money for a bill that is not fully paid.
export async function addBillPaymentsAction(billId, data) {
  return runAction(async (actor) => {
    const result = await billService.addPayments(actor, billId, data);
    revalidatePath("/clinic/billing");
    return result;
  });
}

// Cancels a bill: credit note, and the money paid goes back now or stays due.
export async function cancelBillAction(billId, data) {
  return runAction(async (actor) => {
    const result = await billService.cancel(actor, billId, data);
    revalidatePath("/clinic/billing");
    return result;
  });
}

// Money given back later for a cancelled bill.
export async function refundBillAction(billId, data) {
  return runAction(async (actor) => {
    const result = await billService.refund(actor, billId, data);
    revalidatePath("/clinic/billing");
    return result;
  });
}

// A saved bill loaded back into the billing screen to edit (saving it cancels it and issues a new bill).
export async function getBillForEditAction(billId) {
  return runAction(async (actor) => billService.getForEdit(actor, billId));
}

// Saved bills: a date range, a search text, a status and a page (the service checks the View right and the campus).
export async function searchBillsAction(filters) {
  return runAction(async (actor) => billService.search(actor, filters));
}

// The selected patient's address as one line, for the patient card.
export async function patientAddressForBillAction(patientId) {
  return runAction(async (actor) => patientService.addressLine(actor, patientId));
}

// The desk's patient lookup on the billing page: a UHID, mobile number or name. The patient service checks the View right and the
// campus; only what the desk needs is returned, never the medical history.
export async function findPatientsForBillAction(q) {
  return runAction(async (actor) => {
    const result = await patientService.search(actor, { q, status: "active", page: 1 });
    return result.items.slice(0, 10).map((p) => ({ id: p.id, uhid: p.uhid, fullName: p.fullName, mobileNo: p.mobileNo, gender: p.gender, categoryName: p.categoryName }));
  });
}
