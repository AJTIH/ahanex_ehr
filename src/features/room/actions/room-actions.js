"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { roomService } from "@/features/room/services/roomService";

export async function createRoomAction(data) {
  return runAction(async (actor) => {
    const result = await roomService.create(actor, data);
    revalidatePath("/rooms");
    return result;
  });
}

export async function updateRoomAction(id, data) {
  return runAction(async (actor) => {
    await roomService.update(actor, id, data);
    revalidatePath("/rooms");
    return { ok: true };
  });
}
