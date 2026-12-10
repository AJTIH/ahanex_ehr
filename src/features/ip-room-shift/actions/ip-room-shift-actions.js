"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { ipRoomShiftService } from "@/features/ip-room-shift/services/ipRoomShiftService";
import { paths } from "@/features/ip-room-shift/constants/room-shift-constants";

// One service call; the service checks the rights, validates, saves in one transaction and audits.
export async function saveRoomShiftAction(data) {
  return runAction(async (actor) => {
    const result = await ipRoomShiftService.save(actor, data);
    revalidatePath(paths.home);
    revalidatePath("/ip/beds");
    revalidatePath("/ip/room-rent");
    revalidatePath("/ip/billing");
    revalidatePath("/ip/admissions");
    return result;
  });
}
