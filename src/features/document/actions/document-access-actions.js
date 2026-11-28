"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { documentAccessService } from "@/features/document/services/documentAccessService";

// Each action: authenticate -> exactly one service call -> revalidate.

export async function saveDocumentRightsAction(userId, data) {
  return runAction(async (actor) => {
    const result = await documentAccessService.saveRights(actor, userId, data);
    revalidatePath("/doc/access");
    return result;
  });
}

export async function grantDocumentAccessAction(data) {
  return runAction(async (actor) => {
    const result = await documentAccessService.grant(actor, data);
    revalidatePath(`/doc/documents/${data.documentId}`);
    return result;
  });
}

export async function revokeDocumentGrantAction(documentId, grantId) {
  return runAction(async (actor) => {
    const result = await documentAccessService.revoke(actor, grantId);
    revalidatePath(`/doc/documents/${documentId}`);
    return result;
  });
}
