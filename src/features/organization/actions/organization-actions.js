"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { organizationService } from "@/features/organization/services/organizationService";

export async function updateOrganizationAction(id, data) {
  return runAction(async (actor) => {
    await organizationService.update(actor, id, data);
    revalidatePath("/organizations");
    return { ok: true };
  });
}

export async function updateCampusAction(data) {
  return runAction(async (actor) => {
    await organizationService.updateCampus(actor, data);
    revalidatePath("/campus-details");
    return { ok: true };
  });
}
