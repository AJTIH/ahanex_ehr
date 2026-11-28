"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { approvalService } from "@/features/approval/services/approvalService";
import { executionService } from "@/features/approval/services/executionService";

// Decide on one of your assignments. When the last stage completes the request is APPROVED and its action is run here, after the
// decision has committed, so a failing action never undoes an approval that was given (it shows on "Approval failures" with a retry).
export async function decideAction(assignmentId, data) {
  return runAction(async (actor) => {
    const result = await approvalService.decide(actor, assignmentId, data);
    if (result.executionId) await executionService.run(actor, result.requestId);
    revalidatePath("/approvals");
    revalidatePath(`/approvals/${result.requestId}`);
    return result;
  });
}

export async function cancelRequestAction(requestId) {
  return runAction(async (actor) => {
    await approvalService.cancel(actor, requestId);
    revalidatePath("/approvals");
    revalidatePath(`/approvals/${requestId}`);
    return { ok: true };
  });
}

// "Send profile for approval" on the employee profile page. With no workflow set up for the employee profile nothing is sent.
export async function submitProfileApprovalAction(employeeId) {
  return runAction(async (actor) => {
    const result = await approvalService.submit(actor, { documentType: "EMPLOYEE_PROFILE", subjectId: employeeId });
    revalidatePath(`/hr/employees/${employeeId}/profile`);
    return result;
  });
}
