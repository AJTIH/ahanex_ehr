"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { shiftService } from "@/features/shift/services/shiftService";

const LIST = "/settings/hrm/shifts";

export async function createShiftAction(data) {
  return runAction(async (actor) => {
    const result = await shiftService.create(actor, data);
    revalidatePath(LIST);
    return result;
  });
}

export async function updateShiftAction(id, data) {
  return runAction(async (actor) => {
    await shiftService.update(actor, id, data);
    revalidatePath(LIST);
    return { ok: true };
  });
}

export async function setShiftActiveAction(id, isActive) {
  return runAction(async (actor) => {
    await shiftService.setActive(actor, id, isActive);
    revalidatePath(LIST);
    return { ok: true };
  });
}

// Read for the Departments dialog (loaded when it opens, so the stale-save token is as fresh as possible).
export async function getShiftDepartmentsAction(id) {
  return runAction(async (actor) => shiftService.getDepartments(actor, id));
}

export async function saveShiftDepartmentsAction(id, data) {
  return runAction(async (actor) => {
    const result = await shiftService.saveDepartments(actor, id, data);
    revalidatePath(LIST);
    return result;
  });
}
