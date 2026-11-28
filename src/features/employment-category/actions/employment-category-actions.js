"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { employmentCategoryService } from "@/features/employment-category/services/employmentCategoryService";

export async function createEmploymentCategoryAction(data) {
  return runAction(async (actor) => {
    const result = await employmentCategoryService.create(actor, data);
    revalidatePath("/settings/hrm/categories");
    return result;
  });
}

export async function updateEmploymentCategoryAction(id, data) {
  return runAction(async (actor) => {
    await employmentCategoryService.update(actor, id, data);
    revalidatePath("/settings/hrm/categories");
    return { ok: true };
  });
}
