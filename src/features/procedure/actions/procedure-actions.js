"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { procedureService } from "@/features/procedure/services/procedureService";
import { categoriesPath, proceduresPath } from "@/features/procedure/constants/procedure-constants";

// One service call each; the service checks the permission, validates, writes and audits in one transaction.

export async function createCategoryAction(data) {
  return runAction(async (actor) => {
    const result = await procedureService.createCategory(actor, data);
    revalidatePath(categoriesPath);
    return result;
  });
}

export async function updateCategoryAction(id, data) {
  return runAction(async (actor) => {
    await procedureService.updateCategory(actor, id, data);
    revalidatePath(categoriesPath);
    return { ok: true };
  });
}

export async function deactivateCategoryAction(id) {
  return runAction(async (actor) => {
    await procedureService.deactivateCategory(actor, id);
    revalidatePath(categoriesPath);
    return { ok: true };
  });
}

export async function createProcedureAction(data) {
  return runAction(async (actor) => {
    const result = await procedureService.createProcedure(actor, data);
    revalidatePath(proceduresPath);
    revalidatePath("/clinic/billing");
    return result;
  });
}

export async function updateProcedureAction(id, data) {
  return runAction(async (actor) => {
    await procedureService.updateProcedure(actor, id, data);
    revalidatePath(proceduresPath);
    revalidatePath("/clinic/billing");
    return { ok: true };
  });
}

export async function deactivateProcedureAction(id) {
  return runAction(async (actor) => {
    await procedureService.deactivateProcedure(actor, id);
    revalidatePath(proceduresPath);
    revalidatePath("/clinic/billing");
    return { ok: true };
  });
}
