import { z } from "zod";
import { CLEARANCES, DISCHARGE_TYPES, SUMMARY_FIELDS } from "../constants/discharge-constants.js";

const blank = (v) => v === undefined || v === null || String(v).trim() === "";
const id = (message) => z.preprocess((v) => (blank(v) ? undefined : v), z.coerce.number({ error: message }).int().positive(message));
const optionalText = (max) =>
  z
    .string()
    .trim()
    .max(max, `Keep it within ${max} characters.`)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));
const reason = z.string({ error: "Give a reason." }).trim().min(3, "Give a reason.").max(250, "Keep it within 250 characters.");

export const initiateSchema = z.object({
  admissionId: id("Choose the admission."),
  type: z.enum(DISCHARGE_TYPES.map((t) => t.value), { error: "Choose the type of discharge." }),
  typeNote: optionalText(250),
});

// The summary a doctor writes: every section is optional while it is drafted; the approval checks the required ones.
export const summarySchema = z.object(Object.fromEntries(SUMMARY_FIELDS.map((f) => [f.name, optionalText(f.max)])));

export const clearSchema = z.object({
  kind: z.enum(CLEARANCES.map((c) => c.kind), { error: "Choose the clearance." }),
  note: optionalText(250),
  overrideReason: optionalText(250),
});
export const completeSchema = z.object({ overrideReason: optionalText(250) });
export const cancelSchema = z.object({ reason });
