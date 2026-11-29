import { z } from "zod";
import { PAYMENT_MODE_VALUES, PAYMENT_MODES } from "../constants/visit-constants.js";
import { normalizeAmount } from "../../consultation-fee/rules/fee-rules.js";

const id = z.coerce.number().int().positive();
const choose = (what) => z.coerce.number({ error: `Choose the ${what}.` }).int(`Choose the ${what}.`).positive(`Choose the ${what}.`);

// One payment taken at the desk. The amount is exact text with up to 2 decimals and above 0; UPI and card need the transaction id /
// approval code (never a card number).
export const paymentSchema = z
  .object({
    mode: z.enum(PAYMENT_MODE_VALUES, { error: "Choose how the patient paid." }),
    amount: z
      .string()
      .trim()
      .refine((v) => normalizeAmount(v) !== null && Number(v) > 0, "Enter the amount received.")
      .transform((v) => normalizeAmount(v)),
    reference: z.string().trim().max(40).optional().nullable().transform((v) => (v ? v : null)),
  })
  .refine((p) => !PAYMENT_MODES[p.mode].needsReference || Boolean(p.reference), { message: "Enter the transaction or approval number.", path: ["reference"] });

// The consultation part of a booking: which doctor, which day and session, a slot when the session works by time, and what was paid.
// `overLimit`: the user chose to give a token beyond the session's limit (allowed only by the setting and the right).
export const consultationSchema = z.object(
  {
  doctorId: choose("doctor"),
  visitDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date."),
  sessionId: choose("session"),
  slotStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choose a time.").optional().nullable().transform((v) => v ?? null),
  overLimit: z.boolean().optional().default(false),
  payments: z.array(paymentSchema).max(5).optional().default([]),
},
  { error: "Book the first consultation: choose the doctor, date and session." },
);

// Cancelling a visit: a reason, and, when money was taken, how it goes back (the amount is always everything that is still held).
export const cancelVisitSchema = z.object({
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

// A visit for a patient who already exists.
export const bookVisitSchema = consultationSchema.extend({ patientId: id });

// What the form asks to see before saving: the doctor's sessions and free tokens / slots for a date.
export const availabilitySchema = z.object({
  doctorId: id,
  visitDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date."),
});

// The fees of a booking, for the form. A patient already registered is named by patientId; a new one by their category.
export const quoteSchema = z
  .object({
    doctorId: id,
    visitDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date."),
    patientId: id.optional().nullable(),
    categoryId: id.optional().nullable(),
    withRegistration: z.boolean().optional().default(false),
  })
  .refine((q) => Boolean(q.patientId) || Boolean(q.categoryId), { message: "Choose the patient category.", path: ["categoryId"] });
