"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { workflowService } from "@/features/approval/services/workflowService";
import { approvalService } from "@/features/approval/services/approvalService";

const LIST = "/approval-workflows";
const refresh = (id) => {
  revalidatePath(LIST);
  if (id != null) revalidatePath(`${LIST}/${id}`);
};

export async function createWorkflowAction(data) {
  return runAction(async (actor) => {
    const result = await workflowService.create(actor, data);
    refresh();
    return result;
  });
}

export async function updateWorkflowDetailsAction(id, data) {
  return runAction(async (actor) => {
    const result = await workflowService.updateDetails(actor, id, data);
    refresh(id);
    return result;
  });
}

export async function saveWorkflowDraftAction(id, data) {
  return runAction(async (actor) => {
    const result = await workflowService.saveDraft(actor, id, data);
    refresh(id);
    return result;
  });
}

export async function checkWorkflowDraftAction(id) {
  return runAction(async (actor) => ({ issues: await workflowService.check(actor, id) }));
}

export async function publishWorkflowVersionAction(id) {
  return runAction(async (actor) => {
    const result = await workflowService.publish(actor, id);
    refresh(id);
    return result;
  });
}

export async function discardWorkflowDraftAction(id) {
  return runAction(async (actor) => {
    const result = await workflowService.discardDraft(actor, id);
    refresh(id);
    return result;
  });
}

export async function newWorkflowDraftAction(id) {
  return runAction(async (actor) => {
    const result = await workflowService.newDraft(actor, id);
    refresh(id);
    return result;
  });
}

export async function setWorkflowActiveAction(id, isActive) {
  return runAction(async (actor) => {
    await workflowService.setActive(actor, id, isActive);
    refresh(id);
    return { ok: true };
  });
}

// The "Approval required" switch of a document kind (Approval workflows page).
export async function setApprovalRequiredAction(documentType, required) {
  return runAction(async (actor) => {
    await approvalService.setApprovalRequired(actor, documentType, required);
    refresh();
    return { ok: true };
  });
}
