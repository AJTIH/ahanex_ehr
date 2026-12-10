import { z } from "zod";
import { normalizeAmount } from "../../consultation-fee/rules/fee-rules.js";
import { DIRECT_FEES } from "../constants/visit-constants.js";

const blank = (v) => v === undefined || v === null || String(v).trim() === "";
const orNull = (schema) => z.preprocess((v) => (blank(v) ? null : v), schema.nullable());

const rate = z
  .string({ error: "Enter the amount." })
  .trim()
  .refine((v) => normalizeAmount(v) !== null && Number(v) > 0, "Enter the amount, above 0.")
  .transform((v) => normalizeAmount(v));

// A discount percent: blank or 0 means none.
const percent = orNull(
  z
    .string()
    .trim()
    .regex(/^\d{1,3}(\.\d{1,2})?$/, "Enter the discount percent, for example 10 or 12.5.")
    .refine((v) => Number(v) <= 100, "A percentage cannot be above 100.")
    .transform((v) => (Number(v) === 0 ? null : v)),
);

// One visit: a visit type (a procedure of a visit category) OR a direct consultation fee. The date and time are the clinic's clock; both blank = now.
export const visitSchema = z
  .object({
    requestId: z.uuid({ error: "Reload the page and try again." }),
    directFee: orNull(z.enum(Object.keys(DIRECT_FEES), { error: "Choose the visit type." })),
    procedureId: orNull(z.coerce.number().int().positive("Choose the visit type.")),
    doctorId: z.preprocess((v) => (blank(v) ? undefined : v), z.coerce.number({ error: "Choose the doctor." }).int().positive("Choose the doctor.")),
    performedDate: orNull(z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date.")),
    performedTime: orNull(z.string().trim().regex(/^\d{2}:\d{2}$/, "Enter the time.")),
    rate,
    discountPercent: percent,
    discountReason: z
      .string()
      .trim()
      .max(150, "Keep it within 150 characters.")
      .optional()
      .nullable()
      .transform((v) => (v ? v : null)),
  })
  .superRefine((d, ctx) => {
    if ((d.directFee === null) === (d.procedureId === null)) ctx.addIssue({ code: "custom", path: ["procedureId"], message: "Choose the visit type." });
    if ((d.performedDate === null) !== (d.performedTime === null)) ctx.addIssue({ code: "custom", path: [d.performedDate === null ? "performedDate" : "performedTime"], message: "Enter both the date and the time, or leave both blank." });
    if (d.discountPercent !== null && !d.discountReason) ctx.addIssue({ code: "custom", path: ["discountReason"], message: "Give the reason for the discount." });
  });

export const visitCategorySchema = z.object({
  categoryId: z.coerce.number({ error: "Choose the category." }).int().positive("Choose the category."),
  isActive: z.boolean({ error: "Choose yes or no." }),
});
