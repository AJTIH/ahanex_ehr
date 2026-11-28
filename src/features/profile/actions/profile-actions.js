"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { profileService } from "@/features/profile/services/profileService";

// Each action authenticates, calls the service (which checks the right, the data scope and the section token) and returns the NEW token.
// The route is dynamic (/hr/employees/<employee id>/profile), so the generic pattern is revalidated.
const PROFILE_PAGE = "/hr/employees/[id]/profile";

export async function savePersonalAction(personId, data) {
  return runAction(async (actor) => {
    const result = await profileService.savePersonal(actor, personId, data);
    revalidatePath(PROFILE_PAGE, "page");
    return { updatedAt: result.updatedAt };
  });
}

export async function saveContactAction(personId, data) {
  return runAction(async (actor) => {
    const result = await profileService.saveContact(actor, personId, data);
    revalidatePath(PROFILE_PAGE, "page");
    return { updatedAt: result.updatedAt };
  });
}

export async function saveLanguagesAction(personId, data) {
  return runAction(async (actor) => {
    const result = await profileService.saveLanguages(actor, personId, data);
    revalidatePath(PROFILE_PAGE, "page");
    return { updatedAt: result.updatedAt };
  });
}

export async function saveVerificationAction(personId, data) {
  return runAction(async (actor) => {
    const result = await profileService.saveVerification(actor, personId, data);
    revalidatePath(PROFILE_PAGE, "page");
    return { updatedAt: result.updatedAt };
  });
}
