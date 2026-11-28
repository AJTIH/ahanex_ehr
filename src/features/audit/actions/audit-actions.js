"use server";

import { runAction } from "@/lib/auth/run-action";
import { auditViewService } from "@/features/audit/services/auditViewService";

// authenticate -> one service call (which checks AUDIT.VIEW). Read-only: nothing to revalidate.
export async function auditDetailAction(id) {
  return runAction((actor) => auditViewService.detail(actor, id));
}
