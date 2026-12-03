import { z } from "zod";
import { DOSE_STATUSES, MAX_DURATION_DAYS, ROUTES, TIMINGS } from "../constants/medicine-constants.js";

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
const reason = z.string({ error: "Give a reason." }).trim().min(3, "Give a reason.").max(250, "Keep it within 250 characters.");
const quantity = z.coerce.number({ error: "Enter the quantity." }).int("Enter a whole number.").min(1, "The quantity must be at least 1.").max(100000, "The quantity is too large.");

export const orderSchema = z.object({
  admissionId: id("Choose the admission."),
  itemId: id("Choose the medicine."),
  dose: z.string({ error: "Enter the dose." }).trim().min(1, "Enter the dose.").max(50, "Keep it within 50 characters."),
  route: z.enum(ROUTES.map((r) => r.value), { error: "Choose the route." }),
  frequency: z.string({ error: "Enter the frequency." }).trim().min(1, "Enter the frequency.").max(150, "Keep it within 150 characters."),
  // blank = as needed (SOS)
  timesPerDay: z.preprocess((v) => (blank(v) ? null : v), z.coerce.number().int("Enter a whole number.").min(1, "At least 1 a day.").max(6, "At most 6 a day.").nullable()),
  unitsPerDose: z.preprocess((v) => (blank(v) ? 1 : typeof v === "string" ? Number(v.trim().replace(",", ".")) : v), z.number({ error: "Enter the units a dose takes." }).gt(0, "Enter a number above 0.").max(1000, "That is too many.").refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-9, "Two decimals at most.")),
  durationDays: z.coerce.number({ error: "Enter the number of days." }).int("Enter a whole number.").min(1, "At least 1 day.").max(MAX_DURATION_DAYS, `At most ${MAX_DURATION_DAYS} days; renew the order for longer.`),
  startDate: z.string({ error: "Enter the start date." }).trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the start date."),
  timing: z.enum(TIMINGS.map((t) => t.value), { error: "Choose the timing." }),
  instructions: optionalText(250),
});

export const stopSchema = z.object({ reason });

export const administerSchema = z
  .object({
    status: z.enum(DOSE_STATUSES.map((s) => s.value), { error: "Choose what happened." }),
    givenDose: optionalText(50),
    remarks: optionalText(250),
    actualDate: z.preprocess((v) => (blank(v) ? null : v), z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date.").nullable()),
    actualTime: z.preprocess((v) => (blank(v) ? null : v), z.string().trim().regex(/^\d{2}:\d{2}$/, "Enter the time.").nullable()),
  })
  .superRefine((d, ctx) => {
    if (d.status !== "GIVEN" && !d.remarks) ctx.addIssue({ code: "custom", path: ["remarks"], message: "Give the reason." });
    if ((d.actualDate === null) !== (d.actualTime === null)) ctx.addIssue({ code: "custom", path: [d.actualDate === null ? "actualDate" : "actualTime"], message: "Enter both the date and the time, or neither (now)." });
  });

// An as-needed (SOS) dose given now or earlier.
export const asNeededSchema = z.object({ givenDose: optionalText(50), remarks: optionalText(250) });

// Issue: for an order (orderId) or an emergency issue of an item (itemId, with the reason in remarks).
export const issueSchema = z
  .object({
    admissionId: id("Choose the admission."),
    orderId: optionalId,
    itemId: optionalId,
    quantity,
    remarks: optionalText(250),
  })
  .superRefine((d, ctx) => {
    if (d.orderId === null && d.itemId === null) ctx.addIssue({ code: "custom", path: ["itemId"], message: "Choose the order, or the medicine for an emergency issue." });
    if (d.orderId === null && !d.remarks) ctx.addIssue({ code: "custom", path: ["remarks"], message: "Give the reason for the emergency issue." });
  });

export const returnSchema = z.object({ quantity, reason });
