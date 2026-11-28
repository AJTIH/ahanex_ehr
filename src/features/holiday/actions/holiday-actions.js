"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { holidayService } from "@/features/holiday/services/holidayService";

const LIST = "/settings/hrm/holidays";

export async function createHolidayAction(data) {
  return runAction(async (actor) => {
    const result = await holidayService.create(actor, data);
    revalidatePath(LIST);
    return result;
  });
}

export async function updateHolidayAction(id, data) {
  return runAction(async (actor) => {
    await holidayService.update(actor, id, data);
    revalidatePath(LIST);
    return { ok: true };
  });
}

// Read for the Institutions dialog (loaded when it opens, so the stale-save token is as fresh as possible).
export async function getHolidayOrganizationsAction(id) {
  return runAction(async (actor) => holidayService.getOrganizations(actor, id));
}

export async function saveHolidayOrganizationsAction(id, data) {
  return runAction(async (actor) => {
    const result = await holidayService.saveOrganizations(actor, id, data);
    revalidatePath(LIST);
    return result;
  });
}

export async function setHolidayActiveAction(id, isActive) {
  return runAction(async (actor) => {
    await holidayService.setActive(actor, id, isActive);
    revalidatePath(LIST);
    return { ok: true };
  });
}
