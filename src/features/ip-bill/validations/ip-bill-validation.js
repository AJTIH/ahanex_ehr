import { z } from "zod";
import { normalizeAmount } from "../../consultation-fee/rules/fee-rules.js";
import { PAYMENT_MODES } from "../constants/ip-bill-constants.js";

export const amount = z
  .string({ error: "Enter the amount." })
  .trim()
  .refine((v) => normalizeAmount(v) !== null && Number(v) > 0, "Enter the amount, above 0.")
  .transform((v) => normalizeAmount(v));
const optionalText = (max) =>
  z
    .string()
    .trim()
    .max(max, `Keep it within ${max} characters.`)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));
const reason = z.string({ error: "Give a reason." }).trim().min(3, "Give a reason.").max(250, "Keep it within 250 characters.");
const modeFields = {
  mode: z.enum(Object.keys(PAYMENT_MODES), { error: "Choose how it was paid." }),
  reference: optionalText(40),
};
const needsReference = (d, ctx) => {
  if (PAYMENT_MODES[d.mode]?.needsReference && !d.reference) ctx.addIssue({ code: "custom", path: ["reference"], message: "Enter the transaction or approval number." });
};

export const discountSchema = z.object({ amount, reason });
export const paymentSchema = z.object({ amount, ...modeFields }).superRefine(needsReference);
