"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { campusNameOf } from "@/lib/print/campus-name";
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

// One earlier consultation in full for the A4 window of the history card (the service checks the right and the campus and audits it).
export async function historyEntryAction(visitId) {
  return runAction(async (actor) => {
    const result = await consultationService.historyEntry(actor, visitId);
    return { ...result, campusName: campusNameOf(actor) };
  });
}

// A missing dosage or frequency added from the prescription card (kind: "dosages" | "frequencies"); the service checks the add right.
export async function addPrescriptionMasterAction(kind, name, qtyPerDay = null) {
  return runAction(async (actor) => consultationService.addPrescriptionMaster(actor, kind, name, qtyPerDay));
}

// The heart: marks or unmarks a procedure as the logged-in doctor's favourite.
export async function setFavoriteProcedureAction(procedureId, favorite) {
  return runAction(async (actor) => consultationService.setFavoriteProcedure(actor, procedureId, Boolean(favorite)));
}
