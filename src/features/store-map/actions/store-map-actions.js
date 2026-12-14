"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { storeMapService } from "@/features/store-map/services/storeMapService";

export async function setStoreMapAction(data) {
  return runAction(async (actor) => {
    const result = await storeMapService.set(actor, data);
    revalidatePath("/settings/inventory/store-map");
    return result;
  });
}
