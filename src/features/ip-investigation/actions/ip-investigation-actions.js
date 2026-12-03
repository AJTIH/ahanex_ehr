"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { ipInvestigationService } from "@/features/ip-investigation/services/ipInvestigationService";

// One service call each; the service checks the permission, validates, saves in one transaction and audits.
const refresh = (admissionId) => {
  revalidatePath("/ip/investigations");
  revalidatePath("/ip/billing");
  if (admissionId) revalidatePath(`/ip/admissions/${admissionId}/investigations`);
};

export async function orderInvestigationsAction(data) {
  return runAction(async (actor) => {
    const result = await ipInvestigationService.order(actor, data);
    refresh(data?.admissionId);
    return result;
  });
}

export async function collectInvestigationAction(orderId, data) {
  return runAction(async (actor) => {
    const result = await ipInvestigationService.collect(actor, orderId, data);
    refresh(result.admissionId);
    return result;
  });
}

export async function enterResultAction(orderId, data) {
  return runAction(async (actor) => {
    const result = await ipInvestigationService.enterResult(actor, orderId, data);
    refresh(result.admissionId);
    return result;
  });
}

export async function approveInvestigationAction(orderId) {
  return runAction(async (actor) => {
    const result = await ipInvestigationService.approve(actor, orderId);
    refresh(result.admissionId);
    return result;
  });
}

export async function reviewInvestigationAction(orderId, data) {
  return runAction(async (actor) => {
    const result = await ipInvestigationService.review(actor, orderId, data);
    refresh(result.admissionId);
    return result;
  });
}

export async function cancelInvestigationAction(orderId, data) {
  return runAction(async (actor) => {
    const result = await ipInvestigationService.cancel(actor, orderId, data);
    refresh(result.admissionId);
    return result;
  });
}
