"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { ipServiceService } from "@/features/ip-service/services/ipServiceService";
import { ipVisitService } from "@/features/ip-visit/services/ipVisitService";
import { paths } from "@/features/ip-visit/constants/visit-constants";

// One service call each; the service checks the permission, validates, saves in one transaction and audits.

// A visit is a service line, so the service screens change too.
const refresh = (admissionId) => {
  revalidatePath(paths.home);
  revalidatePath("/ip/services");
  revalidatePath(`/ip/admissions/${admissionId}/services`);
};

export async function enterVisitAction(admissionId, data) {
  return runAction(async (actor) => {
    const result = await ipServiceService.enterVisit(actor, admissionId, data);
    refresh(admissionId);
    return result;
  });
}

export async function cancelVisitAction(admissionId, entryId, data) {
  return runAction(async (actor) => {
    const result = await ipServiceService.cancelVisit(actor, entryId, data);
    refresh(admissionId);
    return result;
  });
}

export async function setVisitCategoryAction(data) {
  return runAction(async (actor) => {
    const result = await ipVisitService.setCategory(actor, data);
    revalidatePath(paths.settings);
    revalidatePath(paths.home);
    return result;
  });
}
