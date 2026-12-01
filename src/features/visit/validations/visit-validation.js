import { z } from "zod";
import { PAYMENT_MODE_VALUES, PAYMENT_MODES } from "../constants/visit-constants.js";
import { normalizeAmount } from "../../consultation-fee/rules/fee-rules.js";
import { cleanName, isValidMobile, normalizeMobile } from "../../patient/rules/patient-normalize.js";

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
  // The held appointment this visit checks in: the visit takes its doctor, day, session and token or time (the service reads them from the appointment).
  appointmentId: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.coerce.number().int().positive().optional()).transform((v) => v ?? null),
  // A token the desk picked on the Appointment screen; without it the lowest free token is given.
  tokenNo: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.coerce.number().int().positive().optional()).transform((v) => v ?? null),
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

// Booking an appointment (a token or slot held for a person): the doctor, day and session, the token or the time, and who it is for: a
// returning patient (patientId) or a new person by name and mobile number (both required).
export const appointmentSchema = z
  .object({
    doctorId: choose("doctor"),
    visitDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date."),
    sessionId: choose("session"),
    tokenNo: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.coerce.number().int().positive().optional()).transform((v) => v ?? null),
    slotStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choose a time.").optional().nullable().transform((v) => v ?? null),
    patientId: z.preprocess((v) => (v === "" || v === null ? undefined : v), id.optional()).transform((v) => v ?? null),
    fullName: z.string().trim().max(120).optional().nullable().transform((v) => (v ? cleanName(v) : null)),
    mobileNo: z.string().trim().optional().nullable().transform((v) => (v ? v : null)),
  })
  .superRefine((d, ctx) => {
    if (d.patientId) return;
    if (!d.fullName || d.fullName.length < 2) ctx.addIssue({ code: "custom", path: ["fullName"], message: "Enter the patient's name." });
    if (!d.mobileNo || !isValidMobile(d.mobileNo)) ctx.addIssue({ code: "custom", path: ["mobileNo"], message: "Enter a 10 digit mobile number." });
  })
  .transform((d) => ({ ...d, mobileNo: d.mobileNo && isValidMobile(d.mobileNo) ? normalizeMobile(d.mobileNo) : d.mobileNo }));

export const cancelAppointmentSchema = z.object({ reason: z.string().trim().min(3, "Give a reason for the cancellation.").max(250) });

// Bulk actions on held appointments (never on real visits). `ids` are the selected appointments: 1 to 200, each once.
const appointmentIds = z.array(id).min(1, "Select at least one appointment.").max(200, "Select at most 200 appointments at a time.").transform((list) => [...new Set(list)]);

export const bulkCancelAppointmentsSchema = z.object({ ids: appointmentIds, reason: z.string().trim().min(3, "Give a reason for the cancellation.").max(250) });

// Transfer to another doctor (same or another department) and session, on the day the appointments are for.
export const transferAppointmentsSchema = z.object({ ids: appointmentIds, doctorId: choose("doctor"), sessionId: choose("session") });

// Change the number of a held token: the booking stays, only the token number changes.
export const moveAppointmentTokenSchema = z.object({ tokenNo: choose("token") });

// Drag and drop: a booking (appointment or visit) takes another free token OR another free time of its own doctor and session.
// Exactly one of the two is given; the service checks it fits the booking's mode.
export const moveBookingSchema = z
  .object({
    tokenNo: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.coerce.number().int().positive().optional()).transform((v) => v ?? null),
    slotStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choose a time.").optional().nullable().transform((v) => v ?? null),
  })
  .refine((d) => (d.tokenNo === null) !== (d.slotStart === null), { message: "Choose a free token or a free time.", path: ["tokenNo"] });

// The token list as a file: one day, optionally narrowed like the screen's filters.
export const appointmentListSchema = z.object({
  visitDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date."),
  format: z.enum(["pdf", "xlsx"], { error: "Choose pdf or xlsx." }),
  speciality: z.string().trim().max(100).optional().nullable().transform((v) => v || null),
  doctorId: z.preprocess((v) => (v === "" || v === null ? undefined : v), id.optional()).transform((v) => v ?? null),
  sessionId: z.preprocess((v) => (v === "" || v === null ? undefined : v), id.optional()).transform((v) => v ?? null),
  status: z.enum(["all", "vacant", "booked"]).optional().default("all"),
});

// The Appointment screen: every doctor with the free tokens or time slots of one day.
export const boardSchema = z.object({ visitDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date.") });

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
