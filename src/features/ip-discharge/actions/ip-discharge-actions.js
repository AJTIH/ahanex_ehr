"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { ipDischargeService } from "@/features/ip-discharge/services/ipDischargeService";

// One service call each; the service checks the permission, validates, saves in one transaction and audits.
const refresh = (admissionId) => {
  revalidatePath("/ip/discharges");
  revalidatePath("/ip/admissions");
  revalidatePath("/ip/beds");
  revalidatePath("/ip/billing");
  if (admissionId) {
    revalidatePath(`/ip/admissions/${admissionId}`);
    revalidatePath(`/ip/admissions/${admissionId}/discharge`);
    revalidatePath(`/ip/admissions/${admissionId}/bill`);
  }
};

export async function startDischargeAction(data) {
  return runAction(async (actor) => {
    const result = await ipDischargeService.initiate(actor, data);
    refresh(result.admissionId);
    return result;
  });
}

export async function saveSummaryAction(admissionId, data) {
  return runAction(async (actor) => {
    const result = await ipDischargeService.saveSummary(actor, admissionId, data);
    refresh(admissionId);
    return result;
  });
}

export async function approveDischargeAction(admissionId) {
  return runAction(async (actor) => {
    const result = await ipDischargeService.approve(actor, admissionId);
    refresh(admissionId);
    return result;
  });
}

export async function cancelDischargeAction(admissionId, data) {
  return runAction(async (actor) => {
    const result = await ipDischargeService.cancel(actor, admissionId, data);
    refresh(admissionId);
    return result;
  });
}

export async function makeFinalBillAction(admissionId) {
  return runAction(async (actor) => {
    const result = await ipDischargeService.makeFinalBill(actor, admissionId);
    refresh(admissionId);
    return result;
  });
}

export async function clearAction(admissionId, data) {
  return runAction(async (actor) => {
    const result = await ipDischargeService.clear(actor, admissionId, data);
    refresh(admissionId);
    return result;
  });
}

export async function completeDischargeAction(admissionId, data) {
  return runAction(async (actor) => {
    const result = await ipDischargeService.complete(actor, admissionId, data);
    refresh(admissionId);
    return result;
  });
}
