"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { consultationService } from "@/features/consultation/services/consultationService";
import { paths } from "@/features/consultation/constants/consultation-constants";

// One service call each; the service checks the permission and that the actor is the visit's doctor, validates, writes and audits.

export async function startConsultationAction(visitId) {
  return runAction(async (actor) => {
    const result = await consultationService.start(actor, visitId);
    revalidatePath(paths.queue);
    return result;
  });
}

export async function saveConsultationDraftAction(consultationId, data) {
  return runAction(async (actor) => consultationService.saveDraft(actor, consultationId, data));
}

export async function completeConsultationAction(consultationId, data) {
  return runAction(async (actor) => {
    const result = await consultationService.complete(actor, consultationId, data);
    revalidatePath(paths.queue);
    revalidatePath(paths.record(result.visitId));
    revalidatePath("/clinic/visits/new");
    return result;
  });
}

export async function addAddendumAction(consultationId, visitId, data) {
  return runAction(async (actor) => {
    const result = await consultationService.addAddendum(actor, consultationId, data);
    revalidatePath(paths.record(visitId));
    return result;
  });
}
