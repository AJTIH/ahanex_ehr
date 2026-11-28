"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { earnTypeService } from "@/features/earn-type/services/earnTypeService";

export async function createEarnTypeAction(data) {
  return runAction(async (actor) => {
    const result = await earnTypeService.create(actor, data);
    revalidatePath("/settings/hrm/earn-types");
    return result;
  });
}

export async function updateEarnTypeAction(id, data) {
  return runAction(async (actor) => {
    await earnTypeService.update(actor, id, data);
    revalidatePath("/settings/hrm/earn-types");
    revalidatePath("/settings/hrm/pay-heads");
    return { ok: true };
  });
}
