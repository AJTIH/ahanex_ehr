"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { floorService } from "@/features/floor/services/floorService";

export async function createFloorAction(data) {
  return runAction(async (actor) => {
    const result = await floorService.create(actor, data);
    revalidatePath("/floors");
    return result;
  });
}

export async function updateFloorAction(id, data) {
  return runAction(async (actor) => {
    await floorService.update(actor, id, data);
    revalidatePath("/floors");
    return { ok: true };
  });
}
