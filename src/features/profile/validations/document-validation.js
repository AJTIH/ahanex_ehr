import { z } from "zod";
import { DOCUMENT_KINDS } from "@/features/profile/lib/profile-constants";
import { text } from "@/features/profile/validations/profile-validation";
import { rowIdSchema } from "@/features/profile/validations/list-validation";

// Shape only. Scope, the two keys for ID proofs, the file's owner and the 50-document bound are the service's job.

const fileId = z.preprocess(
  (value) => (typeof value === "string" ? (/^\d+$/.test(value.trim()) ? Number(value.trim()) : Number.NaN) : value),
  z.number({ message: "Upload the file first." }).int("Upload the file first.").positive("Upload the file first.").max(Number.MAX_SAFE_INTEGER, "Upload the file first."),
);

export const documentIdSchema = rowIdSchema;

export const addDocumentSchema = z.object({
  kind: z.enum(DOCUMENT_KINDS, { message: "Choose what kind of document this is." }),
  title: text(150),
  note: text(300, "The note can have at most 300 characters."),
  fileId,
});

export const setPhotoSchema = z.object({ fileId });

// "view" shows the file in the viewer; "download" saves it (never allowed for an ID proof: it is view-only).
export const accessSchema = z.object({ mode: z.enum(["view", "download"], { message: "Choose view or download." }).default("view") }).default({ mode: "view" });
