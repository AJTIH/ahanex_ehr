import { z } from "zod";
import { normalizeAmount } from "../../consultation-fee/rules/fee-rules.js";
import { AUTH_STATUSES, PAYMENT_MODES } from "../constants/ip-bill-constants.js";

const blank = (v) => v === undefined || v === null || String(v).trim() === "";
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

// Money received: an advance, a security deposit or a payment against the outstanding.
export const receiptSchema = z.object({ type: z.enum(["ADVANCE", "DEPOSIT", "PAYMENT"], { error: "Choose what the money is." }), amount, ...modeFields }).superRefine(needsReference);

// Money given back: an excess (advance or payment credit) or a deposit.
export const refundSchema = z.object({ source: z.enum(["ADVANCE", "DEPOSIT"], { error: "Choose what is refunded." }), amount, ...modeFields, reason }).superRefine(needsReference);

export const adjustDepositSchema = z.object({ amount, reason: optionalText(250) });
export const discountSchema = z.object({ amount, reason });
export const paymentSchema = z.object({ amount, ...modeFields }).superRefine(needsReference);
export const cancelEntrySchema = z.object({ reason });

export const authSchema = z.object({
  insurer: z.string({ error: "Enter the insurer." }).trim().min(1, "Enter the insurer.").max(120),
  policyNo: z.string({ error: "Enter the policy number." }).trim().min(1, "Enter the policy number.").max(40),
  authNo: optionalText(40),
  approvedAmount: z.preprocess((v) => (blank(v) ? null : v), amount.nullable()),
  status: z.enum(AUTH_STATUSES.map((s) => s.value), { error: "Choose the status." }),
  remarks: optionalText(250),
});
export const authUpdateSchema = authSchema.partial({ insurer: true, policyNo: true });
