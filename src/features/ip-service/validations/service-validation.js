import { z } from "zod";
import { normalizeAmount } from "../../consultation-fee/rules/fee-rules.js";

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
const quantity = z.coerce.number({ error: "Enter the quantity." }).int("Enter a whole number.").min(1, "The quantity must be at least 1.").max(99, "The quantity cannot be above 99.");
const reason = z.string({ error: "Give a reason." }).trim().min(3, "Give a reason.").max(250, "Keep it within 250 characters.");

export const orderSchema = z.object({
  admissionId: id("Choose the admission."),
  procedureId: id("Choose the service."),
  quantity,
  remarks: optionalText(250),
});

// A performed service. orderId is set when it fulfils a doctor's order. The date and the time are the clinic's clock; blank = now.
export const entrySchema = z.object({
  admissionId: id("Choose the admission."),
  orderId: optionalId,
  procedureId: id("Choose the service."),
  quantity,
  rate: z
    .string({ error: "Enter the rate." })
    .trim()
    .refine((v) => normalizeAmount(v) !== null, "Enter the rate, for example 250 or 250.50.")
    .transform((v) => normalizeAmount(v)),
  departmentId: optionalId,
  doctorId: optionalId,
  performedBy: optionalText(120),
  remarks: optionalText(250),
  performedDate: z.preprocess((v) => (blank(v) ? null : v), z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date.").nullable()),
  performedTime: z.preprocess((v) => (blank(v) ? null : v), z.string().trim().regex(/^\d{2}:\d{2}$/, "Enter the time.").nullable()),
}).superRefine((d, ctx) => {
  if ((d.performedDate === null) !== (d.performedTime === null)) ctx.addIssue({ code: "custom", path: [d.performedDate === null ? "performedDate" : "performedTime"], message: "Enter both the date and the time, or neither (now)." });
});

export const cancelSchema = z.object({ reason });

export const discountSchema = z
  .object({
    type: z.enum(["PERCENT", "AMOUNT"], { error: "Choose percent or amount." }),
    value: z.string({ error: "Enter the discount." }).trim().regex(/^\d{1,8}(\.\d{1,2})?$/, "Enter the discount, above 0.").refine((v) => Number(v) > 0, "Enter the discount, above 0."),
    reason,
  })
  .refine((d) => d.type !== "PERCENT" || Number(d.value) <= 100, { message: "A percentage cannot be above 100.", path: ["value"] });


// ---- the service entry grid: several services saved together under one Service # ----
const rateText = z
  .string({ error: "Enter the rate." })
  .trim()
  .refine((v) => normalizeAmount(v) !== null, "Enter the rate, for example 250 or 250.50.")
  .transform((v) => normalizeAmount(v));
const pairOrNone = (message) => z.preprocess((v) => (blank(v) ? null : v), z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, message).nullable());
const timeOrNone = z.preprocess((v) => (blank(v) ? null : v), z.string().trim().regex(/^\d{2}:\d{2}$/, "Enter the time.").nullable());
// A discount percent typed in the grid: blank or 0 means none.
const percentOrNone = z.preprocess(
  (v) => (blank(v) ? null : v),
  z
    .string()
    .trim()
    .regex(/^\d{1,3}(\.\d{1,2})?$/, "Enter the discount percent, for example 10 or 12.5.")
    .refine((v) => Number(v) <= 100, "A percentage cannot be above 100.")
    .transform((v) => (Number(v) === 0 ? null : v))
    .nullable(),
);

const batchRow = z.object({
  orderId: optionalId,
  procedureId: id("Choose the service."),
  quantity,
  rate: rateText,
  doctorId: optionalId,
  departmentId: optionalId,
  performedDate: pairOrNone("Enter the date."),
  performedTime: timeOrNone,
  discountPercent: percentOrNone,
  discountReason: optionalText(150),
});

// One save of the grid: 1-30 rows. The entry date and time are the clinic's clock; blank = now. A row may carry its own date and time.
export const batchSchema = z
  .object({
    requestId: z.uuid({ error: "Reload the page and try again." }),
    entryDate: pairOrNone("Enter the entry date."),
    entryTime: timeOrNone,
    // Set when an entry is edited: that entry is cancelled (with the reason) and these rows are saved in its place.
    replace: z.object({ batchId: z.number().int().positive(), reason }).optional(),
    rows: z.array(batchRow, { error: "Add at least one service." }).min(1, "Add at least one service.").max(30, "At most 30 services can be saved at once."),
  })
  .superRefine((d, ctx) => {
    if ((d.entryDate === null) !== (d.entryTime === null)) ctx.addIssue({ code: "custom", path: [d.entryDate === null ? "entryDate" : "entryTime"], message: "Enter both the entry date and the time, or leave both blank." });
    const seen = new Set();
    d.rows.forEach((row, i) => {
      if ((row.performedDate === null) !== (row.performedTime === null)) ctx.addIssue({ code: "custom", path: ["rows", i, row.performedDate === null ? "performedDate" : "performedTime"], message: "Enter both the date and the time, or leave both blank." });
      if (row.discountPercent !== null && !row.discountReason) ctx.addIssue({ code: "custom", path: ["rows", i, "discountReason"], message: "Give the reason for the discount." });
      if (row.orderId !== null) {
        if (seen.has(row.orderId)) ctx.addIssue({ code: "custom", path: ["rows", i, "orderId"], message: "That order is already in this entry." });
        seen.add(row.orderId);
      }
    });
  });
