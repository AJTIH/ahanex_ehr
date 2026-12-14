"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { docMasterService } from "@/features/doc-master/services/docMasterService";

// `key` names the list (legal-entities, streams, groups); the service refuses an unknown one.
export async function createDocMasterAction(key, data) {
  return runAction(async (actor) => {
    const result = await docMasterService.create(actor, key, data);
    revalidatePath(`/settings/doc/${key}`);
    return result;
  });
}

export async function updateDocMasterAction(key, id, data) {
  return runAction(async (actor) => {
    await docMasterService.update(actor, key, id, data);
    revalidatePath(`/settings/doc/${key}`);
    revalidatePath("/settings/doc/categories"); // the category screen shows the trust codes
    return { ok: true };
  });
}
