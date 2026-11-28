"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { oneHourService } from "@/features/attendance-request/services/oneHourService";
import { regularizationService } from "@/features/attendance-request/services/regularizationService";

function refresh() {
  revalidatePath("/hr/attendance");
  revalidatePath("/hr/attendance/requests");
  revalidatePath("/hr/team-attendance", "layout");
  revalidatePath("/hr/attendance-report", "layout");
  revalidatePath("/approvals");
}

// What would happen if this request were sent (no write). Called while a request sheet is open.
export async function previewRegularizationAction(input) {
  return runAction((actor) => regularizationService.preview(actor, input));
}

export async function submitRegularizationAction(input) {
  return runAction(async (actor) => {
    const result = await regularizationService.submit(actor, input);
    refresh();
    return result;
  });
}

export async function withdrawRegularizationAction(requestId) {
  return runAction(async (actor) => {
    const result = await regularizationService.withdraw(actor, requestId);
    refresh();
    return result;
  });
}

export async function previewOneHourAction(input) {
  return runAction((actor) => oneHourService.preview(actor, input));
}

export async function submitOneHourAction(input) {
  return runAction(async (actor) => {
    const result = await oneHourService.submit(actor, input);
    refresh();
    return result;
  });
}

export async function withdrawOneHourAction(requestId) {
  return runAction(async (actor) => {
    const result = await oneHourService.withdraw(actor, requestId);
    refresh();
    return result;
  });
}

export async function cancelOneHourAction(requestId, data) {
  return runAction(async (actor) => {
    const result = await oneHourService.cancel(actor, requestId, data);
    refresh();
    return result;
  });
}
