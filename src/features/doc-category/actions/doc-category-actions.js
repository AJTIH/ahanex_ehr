"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { docCategoryService } from "@/features/doc-category/services/docCategoryService";

export async function createDocCategoryAction(data) {
  return runAction(async (actor) => {
    const result = await docCategoryService.create(actor, data);
    revalidatePath("/settings/doc/categories");
    return result;
  });
}

export async function updateDocCategoryAction(id, data) {
  return runAction(async (actor) => {
    await docCategoryService.update(actor, id, data);
    revalidatePath("/settings/doc/categories");
    return { ok: true };
  });
}

export async function moveDocCategoryAction(id, data) {
  return runAction(async (actor) => {
    const result = await docCategoryService.move(actor, id, data);
    revalidatePath("/settings/doc/categories");
    return result;
  });
}
