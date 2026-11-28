"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { relativeService } from "@/features/profile/services/relativeService";
import { qualificationService } from "@/features/profile/services/qualificationService";
import { experienceService } from "@/features/profile/services/experienceService";

// Each action authenticates, calls the service (right, data scope, person-bound row, row token) and returns { id, updatedAt }.
// The page re-reads the lists after revalidation, so the screen shows what the database now holds.
const PROFILE_PAGE = "/hr/employees/[id]/profile";

const run = (call) =>
  runAction(async (actor) => {
    const result = await call(actor);
    revalidatePath(PROFILE_PAGE, "page");
    return { id: result.id, updatedAt: result.updatedAt };
  });

export async function addRelativeAction(personId, data) {
  return run((actor) => relativeService.add(actor, personId, data));
}
export async function updateRelativeAction(personId, id, data) {
  return run((actor) => relativeService.update(actor, personId, id, data));
}
export async function removeRelativeAction(personId, id, data) {
  return run((actor) => relativeService.deactivate(actor, personId, id, data));
}
export async function restoreRelativeAction(personId, id, data) {
  return run((actor) => relativeService.reactivate(actor, personId, id, data));
}

export async function addQualificationAction(personId, data) {
  return run((actor) => qualificationService.addQualification(actor, personId, data));
}
export async function updateQualificationAction(personId, id, data) {
  return run((actor) => qualificationService.updateQualification(actor, personId, id, data));
}
export async function removeQualificationAction(personId, id, data) {
  return run((actor) => qualificationService.deactivateQualification(actor, personId, id, data));
}
export async function restoreQualificationAction(personId, id, data) {
  return run((actor) => qualificationService.reactivateQualification(actor, personId, id, data));
}

export async function addRegistrationAction(personId, data) {
  return run((actor) => qualificationService.addRegistration(actor, personId, data));
}
export async function updateRegistrationAction(personId, id, data) {
  return run((actor) => qualificationService.updateRegistration(actor, personId, id, data));
}
export async function removeRegistrationAction(personId, id, data) {
  return run((actor) => qualificationService.deactivateRegistration(actor, personId, id, data));
}
export async function restoreRegistrationAction(personId, id, data) {
  return run((actor) => qualificationService.reactivateRegistration(actor, personId, id, data));
}

export async function addExperienceAction(personId, data) {
  return run((actor) => experienceService.add(actor, personId, data));
}
export async function updateExperienceAction(personId, id, data) {
  return run((actor) => experienceService.update(actor, personId, id, data));
}
export async function removeExperienceAction(personId, id, data) {
  return run((actor) => experienceService.deactivate(actor, personId, id, data));
}
export async function restoreExperienceAction(personId, id, data) {
  return run((actor) => experienceService.reactivate(actor, personId, id, data));
}
