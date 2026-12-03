import { z } from "zod";
import { normalizeAmount } from "../../consultation-fee/rules/fee-rules.js";

const blank = (v) => v === undefined || v === null || String(v).trim() === "";
const id = (message) => z.preprocess((v) => (blank(v) ? undefined : v), z.coerce.number({ error: message }).int().positive(message));
const optionalId = z.preprocess((v) => (blank(v) ? null : v), z.coerce.number().int().positive().nullable());
const optionalText = (max) =>
  z
    .string()
    .trim()
    .max(max, `Keep it within ${max} characters.`)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));
const quantity = z.coerce.number({ error: "Enter the quantity." }).int("Enter a whole number.").min(1, "The quantity must be at least 1.").max(99, "The quantity cannot be above 99.");
const reason = z.string({ error: "Give a reason." }).trim().min(3, "Give a reason.").max(250, "Keep it within 250 characters.");

export const orderSchema = z.object({
  admissionId: id("Choose the admission."),
  procedureId: id("Choose the service."),
  quantity,
  remarks: optionalText(250),
});

// A performed service. orderId is set when it fulfils a doctor's order. The date and the time are the clinic's clock; blank = now.
export const entrySchema = z.object({
  admissionId: id("Choose the admission."),
  orderId: optionalId,
  procedureId: id("Choose the service."),
  quantity,
  rate: z
    .string({ error: "Enter the rate." })
    .trim()
    .refine((v) => normalizeAmount(v) !== null, "Enter the rate, for example 250 or 250.50.")
    .transform((v) => normalizeAmount(v)),
  departmentId: optionalId,
  doctorId: optionalId,
  performedBy: optionalText(120),
  remarks: optionalText(250),
  performedDate: z.preprocess((v) => (blank(v) ? null : v), z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date.").nullable()),
  performedTime: z.preprocess((v) => (blank(v) ? null : v), z.string().trim().regex(/^\d{2}:\d{2}$/, "Enter the time.").nullable()),
}).superRefine((d, ctx) => {
  if ((d.performedDate === null) !== (d.performedTime === null)) ctx.addIssue({ code: "custom", path: [d.performedDate === null ? "performedDate" : "performedTime"], message: "Enter both the date and the time, or neither (now)." });
});

export const cancelSchema = z.object({ reason });

export const discountSchema = z
  .object({
    type: z.enum(["PERCENT", "AMOUNT"], { error: "Choose percent or amount." }),
    value: z.string({ error: "Enter the discount." }).trim().regex(/^\d{1,8}(\.\d{1,2})?$/, "Enter the discount, above 0.").refine((v) => Number(v) > 0, "Enter the discount, above 0."),
    reason,
  })
  .refine((d) => d.type !== "PERCENT" || Number(d.value) <= 100, { message: "A percentage cannot be above 100.", path: ["value"] });

export const settingsSchema = z.object({ allowDirect: z.boolean({ error: "Choose yes or no." }) });
