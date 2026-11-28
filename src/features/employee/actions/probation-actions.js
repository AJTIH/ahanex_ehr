"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { errors } from "@/lib/errors";
import { probationService } from "@/features/employee/services/probationService";
import { approvalService } from "@/features/approval/services/approvalService";
import { confirmSchema, extendSchema, EXTENSION_REASON_LABELS } from "@/features/employee/validations/probation-validation";

const KIND = "PROBATION_CONFIRMATION";
const done = (employeeId) => {
  revalidatePath(`/hr/employees/${employeeId}/edit`);
  revalidatePath("/hr/probation-confirmation");
};

// One rule for every way of changing a probation by hand (review, extension, confirmation): while "Approval required" is on for Probation
// confirmation, only the approval authority decides, on the request. HR can only "send for approval". With it off, HR acts directly.
async function requireDirectAllowed() {
  if (await approvalService.isRequired(KIND)) {
    throw errors.validation("Approval is required for probation. Use \"Send for approval - probation\"; the approval authority confirms or extends it.");
  }
}

export async function recordProbationReviewAction(employeeId, data) {
  return runAction(async (actor) => {
    await requireDirectAllowed();
    await probationService.recordReview(actor, employeeId, data);
    done(employeeId);
    return { ok: true };
  });
}

export async function extendProbationAction(employeeId, data) {
  return runAction(async (actor) => {
    await requireDirectAllowed();
    await probationService.extend(actor, employeeId, data);
    done(employeeId);
    return { ok: true };
  });
}

// Confirms at once. Only when "Approval required" is off for Probation confirmation (Settings -> Approval workflows).
export async function confirmProbationAction(employeeId, data) {
  return runAction(async (actor) => {
    await requireDirectAllowed();
    await probationService.confirm(actor, employeeId, confirmSchema.parse(data));
    done(employeeId);
    return { ok: true };
  });
}

// "Send for approval - probation": the sender only sends the request. It carries the start and end date of the probation (the approver sees them);
// the approval authority decides the confirmation date, or extends the probation instead. With approval switched off nothing is sent. With
// approval required and no workflow created, the service refuses with "No workflow created for Probation confirmation".
export async function sendProbationForApprovalAction(employeeId) {
  return runAction(async (actor) => {
    const snapshot = await probationService.snapshotForRequest(actor, employeeId);
    const submitted = await approvalService.submit(actor, { documentType: KIND, subjectId: employeeId, payload: snapshot });
    if (submitted.direct) throw errors.validation("Approval is not required for probation confirmation now. Confirm the employee directly.");
    done(employeeId);
    revalidatePath("/approvals");
    return { ok: true, requestNo: submitted.requestNo };
  });
}

// The approver extends the probation instead of confirming: in ONE transaction the probation is extended and the request is returned to the
// sender with the reason as its comment (so nothing is left waiting for a confirmation that no longer applies). Only a person with a pending
// assignment on the request can do this; the decision itself is the approvalService's.
export async function extendProbationOnRequestAction(assignmentId, data) {
  return runAction(async (actor) => {
    const extension = extendSchema.parse(data);
    const comment = `Probation extended by ${extension.days} days: ${EXTENSION_REASON_LABELS[extension.reasonCode]}. Send it again when the extended probation ends.`;
    const result = await approvalService.decide(actor, assignmentId, { outcome: "RETURNED", comment }, async (conn, request) => {
      if (request.document_type !== KIND) throw errors.validation("This request is not a probation confirmation.");
      await probationService.extendByApprover(conn, actor, { employeeId: Number(request.subject_id), ...extension });
    });
    revalidatePath("/approvals");
    revalidatePath(`/approvals/${result.requestId}`);
    revalidatePath("/hr/probation-confirmation");
    return result;
  });
}
