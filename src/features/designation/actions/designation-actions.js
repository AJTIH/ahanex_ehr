"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { designationService } from "@/features/designation/services/designationService";

export async function createDesignationAction(data) {
  return runAction(async (actor) => {
    const result = await designationService.create(actor, data);
    revalidatePath("/designations");
    return result;
  });
}

export async function updateDesignationAction(id, data) {
  return runAction(async (actor) => {
    await designationService.update(actor, id, data);
    revalidatePath("/designations");
    return { ok: true };
  });
}
