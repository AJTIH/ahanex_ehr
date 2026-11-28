"use server";

import { runAction } from "@/lib/auth/run-action";
import { documentShareService } from "@/features/document/services/documentShareService";

// Each action: authenticate -> exactly one service call.

export async function searchShareRecipientsAction(data) {
  return runAction((actor) => documentShareService.recipients(actor, data));
}

export async function sendDocumentLinkAction(data) {
  return runAction((actor) => documentShareService.send(actor, data));
}
