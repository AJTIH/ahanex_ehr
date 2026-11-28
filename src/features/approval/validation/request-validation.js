import { z } from "zod";
import { DOCUMENT_KIND_CODES } from "@/features/approval/constants/document-kinds";

export const OUTCOMES = ["APPROVED", "REJECTED", "RETURNED", "REVIEWED", "ACKNOWLEDGED"];

export const submitSchema = z.object({
  documentType: z.enum(DOCUMENT_KIND_CODES, { message: "Choose the document kind." }),
  subjectId: z.coerce.number({ message: "Choose the record." }).int().positive("Choose the record."),
  // The non-sensitive parameters the "on approved" action needs (for example the confirmation date). Plain JSON, small.
  payload: z.record(z.string(), z.union([z.string().max(200), z.number(), z.boolean(), z.null()])).nullable().optional().default(null),
});

// Fields an approver fills in with the decision (see `decisionFields` of the document kind). Plain short text; the service checks the names and values.
export const decisionFieldsSchema = z.record(z.string().max(40), z.string().max(40)).nullable().optional().default(null);

export const decideSchema = z.object({
  outcome: z.enum(OUTCOMES, { message: "Choose a decision." }),
  comment: z.preprocess((v) => (typeof v === "string" ? v.trim() : v), z.string().max(500, "Keep the comment under 500 characters.").nullable().optional().default(null)).transform((v) => (v === "" ? null : v)),
  fields: decisionFieldsSchema,
});

export const idSchema = z.coerce.number({ message: "Choose the record." }).int().positive("Choose the record.");
