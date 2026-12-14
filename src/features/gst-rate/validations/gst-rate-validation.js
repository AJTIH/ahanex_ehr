import { z } from "zod";
import { normalizeGstRate } from "../rules/gst-rate-rules.js";

const isoDate = (message) => z.string({ error: message }).trim().regex(/^\d{4}-\d{2}-\d{2}$/, message);
const optionalDate = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Enter the date the rate stops, or leave it blank.");

const windowShape = {
  effectiveFrom: isoDate("Enter the date the rate applies from."),
  effectiveTo: optionalDate,
};

const checkWindow = (d, ctx) => {
  if (d.effectiveTo && d.effectiveFrom && d.effectiveTo < d.effectiveFrom) {
    ctx.addIssue({ code: "custom", path: ["effectiveTo"], message: "The end date cannot be before the start date." });
  }
};

// The rate is a percentage from 0 to 100 with at most two decimals, kept as text ("5.00").
export const createGstRateSchema = z
  .object({
    rate: z
      .union([z.string(), z.number()], { error: "Enter the rate, for example 5 or 12." })
      .refine((v) => normalizeGstRate(v) !== null, "Enter a rate from 0 to 100, with at most two decimals.")
      .transform((v) => normalizeGstRate(v)),
    ...windowShape,
  })
  .superRefine(checkWindow);

// The rate itself is fixed once created (batches and sales keep the number): only the window and the active flag change.
export const updateGstRateSchema = z.object({ ...windowShape, isActive: z.boolean() }).superRefine(checkWindow);
