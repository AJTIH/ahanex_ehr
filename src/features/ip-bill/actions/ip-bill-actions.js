"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { ipBillService } from "@/features/ip-bill/services/ipBillService";

// One service call each; the service checks the permission, validates, saves in one transaction and audits.
const refresh = (admissionId) => {
  revalidatePath("/ip/billing");
  if (admissionId) revalidatePath(`/ip/admissions/${admissionId}/bill`);
};

export async function receiveMoneyAction(admissionId, data) {
  return runAction(async (actor) => {
    const result = await ipBillService.receive(actor, admissionId, data);
    refresh(admissionId);
    return result;
  });
}

export async function refundMoneyAction(admissionId, data) {
  return runAction(async (actor) => {
    const result = await ipBillService.refund(actor, admissionId, data);
    refresh(admissionId);
    return result;
  });
}

export async function adjustDepositAction(admissionId, data) {
  return runAction(async (actor) => {
    const result = await ipBillService.adjustDeposit(actor, admissionId, data);
    refresh(admissionId);
    return result;
  });
}

export async function giveDiscountAction(admissionId, data) {
  return runAction(async (actor) => {
    const result = await ipBillService.discount(actor, admissionId, data);
    refresh(admissionId);
    return result;
  });
}

export async function cancelEntryAction(admissionId, entryId, data) {
  return runAction(async (actor) => {
    const result = await ipBillService.cancelEntry(actor, admissionId, entryId, data);
    refresh(admissionId);
    return result;
  });
}

export async function generateInterimBillAction(admissionId) {
  return runAction(async (actor) => {
    const result = await ipBillService.generateInterim(actor, admissionId);
    refresh(admissionId);
    return result;
  });
}

export async function addAuthAction(admissionId, data) {
  return runAction(async (actor) => {
    const result = await ipBillService.addAuth(actor, admissionId, data);
    refresh(admissionId);
    return result;
  });
}

export async function updateAuthAction(admissionId, authId, data) {
  return runAction(async (actor) => {
    const result = await ipBillService.updateAuth(actor, admissionId, authId, data);
    refresh(admissionId);
    return result;
  });
}
