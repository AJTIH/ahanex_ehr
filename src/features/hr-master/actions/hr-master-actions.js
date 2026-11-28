"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { hrMasterService } from "@/features/hr-master/services/hrMasterService";
import { getHrMaster, hrMasterPath } from "@/features/hr-master/constants/hr-masters";

// `key` names the list (religions, districts, ...); the service refuses an unknown one.
const refresh = (key) => {
  const master = getHrMaster(key);
  if (master) revalidatePath(hrMasterPath(master));
};

export async function createHrMasterAction(key, data) {
  return runAction(async (actor) => {
    const result = await hrMasterService.create(actor, key, data);
    refresh(key);
    return result;
  });
}

export async function updateHrMasterAction(key, id, data) {
  return runAction(async (actor) => {
    await hrMasterService.update(actor, key, id, data);
    refresh(key);
    return { ok: true };
  });
}
