"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { leaveApplicationReadService } from "@/features/leave-application/services/leaveApplicationReadService";
import { leaveApplicationService } from "@/features/leave-application/services/leaveApplicationService";

function refresh() {
  revalidatePath("/hr/leave/my");
  revalidatePath("/hr/leave/applications");
  revalidatePath("/hr/leave/balances", "layout");
  revalidatePath("/approvals");
}

// What would happen if this application were sent (no write). Called while the apply sheet is open.
export async function previewLeaveAction(input) {
  return runAction((actor) => leaveApplicationService.preview(actor, input));
}

// Apply on behalf (HR): find the employee, then what the apply sheet needs for them. Reads only: nothing is refreshed.
export async function searchLeaveEmployeesAction(query) {
  return runAction((actor) => leaveApplicationReadService.searchEmployees(actor, query));
}

export async function getApplyOptionsAction(employmentId) {
  return runAction((actor) => leaveApplicationReadService.getApplyOptions(actor, employmentId));
}

export async function submitLeaveAction(input) {
  return runAction(async (actor) => {
    const result = await leaveApplicationService.submit(actor, input);
    refresh();
    return result;
  });
}

export async function withdrawLeaveAction(applicationId) {
  return runAction(async (actor) => {
    const result = await leaveApplicationService.withdraw(actor, applicationId);
    refresh();
    return result;
  });
}

export async function remindLeaveAction(applicationId) {
  return runAction(async (actor) => {
    const result = await leaveApplicationService.remind(actor, applicationId);
    refresh();
    return result;
  });
}

export async function cancelLeaveAction(applicationId, data) {
  return runAction(async (actor) => {
    const result = await leaveApplicationService.cancel(actor, applicationId, data);
    refresh();
    return result;
  });
}
