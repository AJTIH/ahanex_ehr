"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { profileDocumentService } from "@/features/profile/services/profileDocumentService";

// The file bytes never pass through these actions: the browser uploads to /api/files/upload (scan, type check, encryption), then
// asks here to attach the uploaded file to the person. Each action authenticates and calls one service method, which checks the right,
// the person's scope and (for an ID proof) both sensitive keys again. Opening a file returns a link that works once for 60 seconds.
const PROFILE_PAGE = "/hr/employees/[id]/profile";

export async function addDocumentAction(personId, data) {
  return runAction(async (actor) => {
    const result = await profileDocumentService.add(actor, personId, data);
    revalidatePath(PROFILE_PAGE, "page");
    return { id: result.id };
  });
}

export async function deactivateDocumentAction(personId, documentId) {
  return runAction(async (actor) => {
    const result = await profileDocumentService.deactivate(actor, personId, documentId);
    revalidatePath(PROFILE_PAGE, "page");
    return { id: result.id };
  });
}

// No revalidation: opening a file changes nothing on the page.
export async function openDocumentAction(personId, documentId, mode) {
  return runAction((actor) => profileDocumentService.requestAccess(actor, personId, documentId, { mode }));
}

export async function setPhotoAction(personId, data) {
  return runAction(async (actor) => {
    const result = await profileDocumentService.setPhoto(actor, personId, data);
    revalidatePath(PROFILE_PAGE, "page");
    return { id: result.id };
  });
}

export async function openPhotoAction(personId) {
  return runAction((actor) => profileDocumentService.requestPhotoAccess(actor, personId));
}
