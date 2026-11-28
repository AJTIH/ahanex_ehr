"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { leaveTypeService } from "@/features/leave-type/services/leaveTypeService";

const LIST = "/settings/hrm/leave-types";

export async function createLeaveTypeAction(data) {
  return runAction(async (actor) => {
    const result = await leaveTypeService.create(actor, data);
    revalidatePath(LIST);
    return result;
  });
}

export async function updateLeaveTypeAction(id, data) {
  return runAction(async (actor) => {
    await leaveTypeService.update(actor, id, data);
    revalidatePath(LIST);
    return { ok: true };
  });
}

export async function setLeaveTypeActiveAction(id, isActive) {
  return runAction(async (actor) => {
    await leaveTypeService.setActive(actor, id, isActive);
    revalidatePath(LIST);
    return { ok: true };
  });
}

// Read for the Entitlements dialog (loaded when it opens, so the stale-save token is as fresh as possible).
export async function getLeaveEntitlementsAction(id) {
  return runAction(async (actor) => leaveTypeService.getEntitlements(actor, id));
}

export async function saveLeaveEntitlementsAction(id, data) {
  return runAction(async (actor) => {
    const result = await leaveTypeService.saveEntitlements(actor, id, data);
    revalidatePath(LIST);
    return result;
  });
}
