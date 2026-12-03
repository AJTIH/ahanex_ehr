"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { assessmentService } from "@/features/assessment/services/assessmentService";
import { paths } from "@/features/assessment/constants/assessment-constants";

// One service call each; the service checks the permission, validates, writes and audits.

export async function saveAssessmentAction(visitId, data) {
  return runAction(async (actor) => {
    const result = await assessmentService.save(actor, visitId, data);
    revalidatePath(paths.queue);
    return result;
  });
}

export async function completeAssessmentAction(visitId, data) {
  return runAction(async (actor) => {
    const result = await assessmentService.save(actor, visitId, data, { complete: true });
    revalidatePath(paths.queue);
    revalidatePath(paths.record(visitId));
    return result;
  });
}
