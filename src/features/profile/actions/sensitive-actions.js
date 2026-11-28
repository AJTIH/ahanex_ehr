"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { statutoryService } from "@/features/profile/services/statutoryService";
import { bankService } from "@/features/profile/services/bankService";

// The Statutory and Bank sections. A save returns the NEW section token; a reveal returns one stored value for this response only
// (never revalidated, never cached, never logged: the value is the whole point). The services check both keys (the profile right and
// the sensitive right with the user's switch) and write the audit rows; nothing here echoes the input back.
const PROFILE_PAGE = "/hr/employees/[id]/profile";

export async function saveStatutoryAction(personId, data) {
  return runAction(async (actor) => {
    const result = await statutoryService.save(actor, personId, data);
    revalidatePath(PROFILE_PAGE, "page");
    return { updatedAt: result.updatedAt };
  });
}

export async function saveBankAction(personId, data) {
  return runAction(async (actor) => {
    const result = await bankService.save(actor, personId, data);
    revalidatePath(PROFILE_PAGE, "page");
    return { updatedAt: result.updatedAt };
  });
}

export async function revealStatutoryAction(personId, field) {
  return runAction(async (actor) => {
    const result = await statutoryService.reveal(actor, personId, field);
    return { value: result.value };
  });
}

export async function revealBankAction(personId, field) {
  return runAction(async (actor) => {
    const result = await bankService.reveal(actor, personId, field);
    return { value: result.value };
  });
}
