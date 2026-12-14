import { z } from "zod";
import { FLAGS, PRIORITIES } from "../constants/investigation-constants.js";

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

// One order can carry several tests: they are saved as separate orders.
export const orderSchema = z.object({
  admissionId: id("Choose the admission."),
  procedureIds: z.array(id("Choose the tests.")).min(1, "Choose at least one test.").max(30, "At most 30 tests at a time."),
  priority: z.enum(PRIORITIES.map((p) => p.value), { error: "Choose the priority." }),
  clinicalNotes: optionalText(250),
});
// Direct billing needs only the admission and the tests.
export const billSchema = orderSchema.pick({ admissionId: true, procedureIds: true });
export const collectSchema = z.object({ sampleNote: optionalText(150) });
export const resultSchema = z.object({
  resultText: z.string({ error: "Enter the result." }).trim().min(1, "Enter the result.").max(4000, "Keep it within 4000 characters."),
  flag: z.enum(FLAGS.map((f) => f.value), { error: "Choose normal, abnormal or critical." }),
});
export const reviewSchema = z.object({ note: optionalText(250) });
export const cancelSchema = z.object({ reason });
