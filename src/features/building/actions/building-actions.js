"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { buildingService } from "@/features/building/services/buildingService";

export async function createBuildingAction(data) {
  return runAction(async (actor) => {
    const result = await buildingService.create(actor, data);
    revalidatePath("/buildings");
    return result;
  });
}

export async function updateBuildingAction(id, data) {
  return runAction(async (actor) => {
    await buildingService.update(actor, id, data);
    revalidatePath("/buildings");
    return { ok: true };
  });
}
