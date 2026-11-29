import { z } from "zod";
import { FEE_TYPE_VALUES } from "../constants/fee-constants.js";
import { normalizeAmount } from "../rules/fee-rules.js";

const optionalId = z.coerce.number().int().positive().optional().nullable().transform((v) => v ?? null);

// A new fee row. The amount is text with up to 2 decimals (never a float); the registration fee names no doctor.
export const setFeeSchema = z
  .object({
    feeType: z.enum(FEE_TYPE_VALUES, { error: "Choose the fee." }),
    doctorId: optionalId,
    categoryId: optionalId,
    amount: z
      .string()
      .trim()
      .refine((v) => normalizeAmount(v) !== null, "Enter an amount, for example 300 or 300.50. Use 0 for no fee.")
      .transform((v) => normalizeAmount(v)),
    effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date the fee starts."),
  })
  .refine((d) => d.feeType !== "REGISTRATION" || d.doctorId === null, { message: "The registration fee does not depend on the doctor.", path: ["doctorId"] });

export const feeFilterSchema = z.object({
  feeType: z.enum(FEE_TYPE_VALUES).optional().catch(undefined),
});
