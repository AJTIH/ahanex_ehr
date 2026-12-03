import { z } from "zod";
import { normalizeAmount } from "../../consultation-fee/rules/fee-rules.js";
import { paymentSchema } from "../../visit/validations/visit-validation.js";
import { PAYMENT_MODE_VALUES, PAYMENT_MODES } from "../../visit/constants/visit-constants.js";

const optionalText = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

// A discount is a percentage (above 0, up to 100, 2 decimals) or a rupee amount (above 0). null = none.
export const discountSchema = z
  .object({
    type: z.enum(["PERCENT", "AMOUNT"], { error: "Choose percent or amount." }),
    value: z
      .string({ error: "Enter the discount." })
      .trim()
      .refine((v) => normalizeAmount(v) !== null && Number(v) > 0, "Enter the discount, above 0.")
      .transform((v) => normalizeAmount(v)),
  })
  .refine((d) => d.type !== "PERCENT" || Number(d.value) <= 100, { message: "A percentage cannot be above 100.", path: ["value"] })
  .optional()
  .nullable()
  .transform((v) => v ?? null);

const lineSchema = z.object({
  procedureId: z.coerce.number({ error: "Choose a procedure." }).int().positive("Choose a procedure."),
  quantity: z.coerce.number({ error: "Enter the quantity." }).int("Enter a whole number.").min(1, "The quantity must be at least 1.").max(99, "The quantity cannot be above 99."),
  rate: z
    .string({ error: "Enter the rate." })
    .trim()
    .refine((v) => normalizeAmount(v) !== null, "Enter the rate, for example 250 or 250.50.")
    .transform((v) => normalizeAmount(v)),
  discount: discountSchema,
  discountReason: optionalText(150),
  // The consultation's procedure requests this line bills (ids from the pending list); only for a bill of a registered patient.
  requestIds: z.array(z.coerce.number().int().positive()).max(30).optional().default([]),
});

// A bill is for a registered patient (patientId) or a direct bill with no UHID (a name, and a mobile number if the patient gives one).
// Any discount, on a line or on the whole bill, needs a reason. `payments` are what was received when the bill was saved (optional).
export const createBillSchema = z
  .object({
    patientId: z.coerce
      .number()
      .int()
      .positive()
      .optional()
      .nullable()
      .transform((v) => v ?? null),
    walkInName: optionalText(120),
    walkInMobile: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((v) => (v ? v : null))
      .refine((v) => v === null || /^\d{10,15}$/.test(v), "Enter the mobile number in digits only."),
    lines: z.array(lineSchema).min(1, "Add at least one procedure.").max(50, "A bill can have at most 50 lines."),
    discount: discountSchema,
    discountReason: optionalText(150),
    payments: z.array(paymentSchema).max(5).optional().default([]),
  })
  .superRefine((d, ctx) => {
    if (d.patientId === null && !d.walkInName) ctx.addIssue({ code: "custom", path: ["walkInName"], message: "Enter the patient name." });
    const seen = new Set();
    d.lines.forEach((line, index) => {
      if (seen.has(line.procedureId)) ctx.addIssue({ code: "custom", path: ["lines"], message: "A procedure is on the bill twice. Change its quantity instead." });
      seen.add(line.procedureId);
      if (line.discount && !line.discountReason) ctx.addIssue({ code: "custom", path: ["lines", index, "discountReason"], message: `Line ${index + 1}: give a reason for the discount.` });
    });
    if (d.discount && !d.discountReason) ctx.addIssue({ code: "custom", path: ["discountReason"], message: "Give a reason for the bill discount." });
  })
  // A registered patient's bill carries no typed name or mobile number; a reason without a discount is dropped.
  .transform((d) => ({
    ...(d.patientId === null ? d : { ...d, walkInName: null, walkInMobile: null }),
    lines: d.lines.map((l) => ({ ...l, discountReason: l.discount ? l.discountReason : null })),
    discountReason: d.discount ? d.discountReason : null,
  }));

// More money for a bill that is not fully paid.
export const addPaymentsSchema = z.object({ payments: z.array(paymentSchema).min(1, "Add the payment received.").max(5) });

// Cancelling a bill: a reason, and how the money paid so far goes back. `refund` null = the money is not returned yet (it stays due).
// The amount returned now is always everything that was paid.
export const cancelBillSchema = z.object({
  reason: z.string().trim().min(3, "Give a reason for the cancellation.").max(250),
  refund: z
    .object({
      mode: z.enum(PAYMENT_MODE_VALUES, { error: "Choose how the money is returned." }),
      reference: z.string().trim().max(40).optional().nullable().transform((v) => (v ? v : null)),
    })
    .refine((r) => !PAYMENT_MODES[r.mode].needsReference || Boolean(r.reference), { message: "Enter the transaction or approval number.", path: ["reference"] })
    .optional()
    .nullable()
    .transform((v) => v ?? null),
});

// Money given back later for a cancelled bill (part or all of what is still due).
export const refundSchema = paymentSchema;
