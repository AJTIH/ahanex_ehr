import { z } from "zod";
import { normalizeAmount } from "../../consultation-fee/rules/fee-rules.js";
import { amount, discountSchema, paymentSchema } from "../../ip-bill/validations/ip-bill-validation.js";

// One save of the Discharge billing screen. Discount, deposit and payment are each optional (null when not used); the rules and limits are the account's.
export const settleSchema = z.object({
  requestId: z.uuid("Reload the page and try again."),
  expectedNet: z
    .string({ error: "Reload the page and try again." })
    .trim()
    .refine((v) => normalizeAmount(v) !== null && Number(v) >= 0, "Reload the page and try again.")
    .transform((v) => normalizeAmount(v)),
  discount: discountSchema.nullish().transform((v) => v ?? null),
  useDeposit: amount.nullish().transform((v) => v ?? null),
  payment: paymentSchema.nullish().transform((v) => v ?? null),
  payType: z.enum(["CASH", "CREDIT"], { error: "Choose cash or credit." }),
  creditCustomerId: z.preprocess((v) => (v === undefined || v === null || v === "" ? null : v), z.coerce.number().int().positive().nullable()),
}).refine((d) => d.payType !== "CREDIT" || d.creditCustomerId !== null, { message: "Choose the credit customer.", path: ["creditCustomerId"] });
