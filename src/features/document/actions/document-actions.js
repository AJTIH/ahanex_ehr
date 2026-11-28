"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { documentService } from "@/features/document/services/documentService";

export async function createDocumentAction(data) {
  return runAction(async (actor) => {
    const result = await documentService.create(actor, data);
    revalidatePath("/doc/documents");
    return result;
  });
}

export async function updateDocumentAction(id, data) {
  return runAction(async (actor) => {
    await documentService.update(actor, id, data);
    revalidatePath("/doc/documents");
    revalidatePath(`/doc/documents/${id}`);
    return { ok: true };
  });
}

export async function addDocumentVersionAction(id, data) {
  return runAction(async (actor) => {
    const result = await documentService.addVersion(actor, id, data);
    revalidatePath("/doc/documents");
    revalidatePath(`/doc/documents/${id}`);
    return result;
  });
}

export async function setDocumentArchivedAction(id, archived) {
  return runAction(async (actor) => {
    await documentService.setArchived(actor, id, archived === true);
    revalidatePath("/doc/documents");
    revalidatePath(`/doc/documents/${id}`);
    return { ok: true };
  });
}

// The search behind the custodian fields: a few active employees matching what was typed.
export async function searchDocumentEmployeesAction(q) {
  return runAction(async (actor) => documentService.searchEmployees(actor, q));
}

// Approves a draft directly (no review step).
export async function approveDocumentAction(id) {
  return runAction(async (actor) => {
    const result = await documentService.approve(actor, id);
    revalidatePath("/doc/documents");
    revalidatePath(`/doc/documents/${id}`);
    return result;
  });
}
