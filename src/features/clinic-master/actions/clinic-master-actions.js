"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { clinicMasterService } from "@/features/clinic-master/services/clinicMasterService";

// `key` names the list (patient-categories, relationships); the service refuses an unknown one.
export async function createClinicMasterAction(key, data) {
  return runAction(async (actor) => {
    const result = await clinicMasterService.create(actor, key, data);
    revalidatePath(`/clinic/masters/${key}`);
    return result;
  });
}

export async function updateClinicMasterAction(key, id, data) {
  return runAction(async (actor) => {
    await clinicMasterService.update(actor, key, id, data);
    revalidatePath(`/clinic/masters/${key}`);
    return { ok: true };
  });
}
