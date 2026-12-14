"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { roomRentService } from "@/features/ip-room-rent/services/roomRentService";

// One service call each; the service checks the permission, validates, saves in one transaction and audits.

const refresh = (admissionId = null) => {
  revalidatePath("/ip/room-rent");
  revalidatePath("/settings/ip/room-tariff");
  revalidatePath("/settings/ip/billing-policy");
  if (admissionId) revalidatePath(`/ip/admissions/${admissionId}/rent`);
};

export async function addTariffAction(data) {
  return runAction(async (actor) => {
    const result = await roomRentService.addTariff(actor, data);
    refresh();
    return result;
  });
}

export async function updatePolicyAction(data) {
  return runAction(async (actor) => {
    const result = await roomRentService.updatePolicy(actor, data);
    refresh();
    return result;
  });
}

export async function generateRentAction(admissionId) {
  return runAction(async (actor) => {
    const result = await roomRentService.generateFor(actor, admissionId);
    refresh(admissionId);
    return result;
  });
}

export async function generateAllRentAction() {
  return runAction(async (actor) => {
    const result = await roomRentService.generateAll(actor);
    refresh();
    return result;
  });
}

export async function addAddonAction(data) {
  return runAction(async (actor) => {
    const result = await roomRentService.addAddon(actor, data);
    refresh(data?.admissionId);
    return result;
  });
}

export async function stopAddonAction(admissionId, addonId) {
  return runAction(async (actor) => {
    const result = await roomRentService.stopAddon(actor, admissionId, addonId);
    refresh(admissionId);
    return result;
  });
}

export async function cancelChargeAction(admissionId, chargeId, data) {
  return runAction(async (actor) => {
    const result = await roomRentService.cancelCharge(actor, chargeId, data);
    refresh(admissionId);
    return result;
  });
}

export async function discountChargeAction(admissionId, chargeId, data) {
  return runAction(async (actor) => {
    const result = await roomRentService.discountCharge(actor, chargeId, data);
    refresh(admissionId);
    return result;
  });
}

export async function editRentRateAction(admissionId, chargeId, data) {
  return runAction(async (actor) => {
    const result = await roomRentService.editRate(actor, chargeId, data);
    refresh(admissionId);
    return result;
  });
}
