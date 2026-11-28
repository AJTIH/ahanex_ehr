"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { sessionAdminService } from "@/features/session/services/sessionAdminService";

// authenticate -> one service call (which checks SESSION.REVOKE) -> revalidate.
export async function endSessionAction(sessionId) {
  return runAction(async (actor) => {
    await sessionAdminService.revoke(actor, sessionId);
    revalidatePath("/settings/sessions");
    return { ok: true };
  });
}
