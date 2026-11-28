"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { payHeadService } from "@/features/pay-head/services/payHeadService";

export async function createPayHeadAction(data) {
  return runAction(async (actor) => {
    const result = await payHeadService.create(actor, data);
    revalidatePath("/settings/hrm/pay-heads");
    return result;
  });
}

export async function updatePayHeadAction(id, data) {
  return runAction(async (actor) => {
    await payHeadService.update(actor, id, data);
    revalidatePath("/settings/hrm/pay-heads");
    return { ok: true };
  });
}
