"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { notificationService } from "@/features/notification/services/notificationService";

// The bell and /notifications. The service limits every call to the signed-in user's own notifications.
function refresh() {
  revalidatePath("/", "layout"); // the bell sits in the top bar of every shell
}

export async function markNotificationReadAction(id) {
  return runAction(async (actor) => {
    const result = await notificationService.markRead(actor, id);
    refresh();
    return result;
  });
}

export async function markAllNotificationsReadAction() {
  return runAction(async (actor) => {
    const result = await notificationService.markAllRead(actor);
    refresh();
    return result;
  });
}
