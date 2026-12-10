"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { ipRoomTypeService } from "@/features/ip-room-type/services/ipRoomTypeService";

// One service call each; the service checks the permission, validates, saves in one transaction and audits.

const refresh = () => {
  revalidatePath("/settings/ip/room-types");
  revalidatePath("/settings/ip/beds");
  revalidatePath("/settings/ip/room-tariff");
};

export async function createRoomTypeAction(data) {
  return runAction(async (actor) => {
    const result = await ipRoomTypeService.create(actor, data);
    refresh();
    return result;
  });
}

export async function updateRoomTypeAction(id, data) {
  return runAction(async (actor) => {
    const result = await ipRoomTypeService.update(actor, id, data);
    refresh();
    return result;
  });
}
