"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { ipStationService } from "@/features/ip-station/services/ipStationService";

// One service call each; the service checks the permission, validates, saves in one transaction and audits.

const refresh = () => {
  revalidatePath("/settings/ip/stations");
  revalidatePath("/nursing/inpatients");
};

export async function createStationAction(data) {
  return runAction(async (actor) => {
    const result = await ipStationService.create(actor, data);
    refresh();
    return result;
  });
}

export async function updateStationAction(id, data) {
  return runAction(async (actor) => {
    const result = await ipStationService.update(actor, id, data);
    refresh();
    return result;
  });
}
