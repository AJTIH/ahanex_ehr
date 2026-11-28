"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { roleService } from "@/features/role/services/roleService";

export async function createRoleAction(data) {
  return runAction(async (actor) => {
    const result = await roleService.create(actor, data);
    revalidatePath("/roles");
    return result;
  });
}

export async function updateRoleAction(id, data) {
  return runAction(async (actor) => {
    await roleService.update(actor, id, data);
    revalidatePath("/roles");
    return { ok: true };
  });
}
