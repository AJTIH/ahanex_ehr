"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { profilePhotoService } from "@/features/user/services/profilePhotoService";

// Each action: authenticate -> exactly one service call -> revalidate every layout that shows the avatar.

export async function uploadProfilePhotoAction(formData) {
  return runAction(async (actor) => {
    await profilePhotoService.setOwn(actor, formData.get("photo"));
    revalidatePath("/", "layout"); // topbar and sidebar avatars show it too
    return { ok: true };
  });
}

export async function removeProfilePhotoAction() {
  return runAction(async (actor) => {
    await profilePhotoService.removeOwn(actor);
    revalidatePath("/", "layout"); // topbar and sidebar avatars show it too
    return { ok: true };
  });
}
