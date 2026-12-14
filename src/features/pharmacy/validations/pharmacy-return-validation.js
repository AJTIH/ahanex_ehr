import { z } from "zod";
import { PAYMENT_MODES, PAYMENT_MODE_VALUES } from "../../visit/constants/visit-constants.js";

// Shape only: that a line belongs to the sale, the returnable quantity, the sale date and the rights are checked by the service.
const id = (message) => z.coerce.number({ error: message }).int(message).positive(message);
const isoDate = (message) => z.string({ error: message }).regex(/^\d{4}-\d{2}-\d{2}$/, message);
const quantity = z.coerce.number({ error: "Enter the quantity." }).int("Enter a whole number.").min(1, "The quantity must be at least 1.").max(1000000, "That quantity is too large.");

// Today's date in the clinic's timezone (Asia/Kolkata), as YYYY-MM-DD.
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const validDate = (v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

export const saleReturnLineSchema = z.object({
  saleLineId: id("Choose the sale line."),
  quantity,
});

// "Refund now": the money goes back at the desk. The amount is never sent - it is the credit note total (or what the sale holds if less).
const refundNowSchema = z
  .object({
    mode: z.enum(PAYMENT_MODE_VALUES, { error: "Choose how the money is returned." }),
    reference: z.string().trim().max(40).optional().nullable().transform((v) => (v ? v : null)),
  })
  .refine((r) => !PAYMENT_MODES[r.mode].needsReference || Boolean(r.reference), { message: "Enter the transaction or approval number.", path: ["reference"] });

export const saveSaleReturnSchema = z
  .object({
    saleId: id("Choose the sale."),
    returnDate: isoDate("Enter the return date.")
      .refine(validDate, "Enter a valid return date.")
      .refine((v) => v <= today(), "The return date cannot be in the future."),
    reason: z.string({ error: "Give a reason for the return." }).trim().min(3, "Give a reason for the return.").max(250, "The reason is too long."),
    lines: z.array(saleReturnLineSchema).min(1, "Choose at least one item to return.").max(100, "A return can have at most 100 lines."),
    refundNow: refundNowSchema.optional().nullable().transform((v) => v ?? null),
    requestId: z.uuid({ error: "The form is out of date. Reload and try again." }),
  })
  .superRefine((d, ctx) => {
    const seen = new Set();
    for (const line of d.lines) {
      if (seen.has(line.saleLineId)) ctx.addIssue({ code: "custom", path: ["lines"], message: "A sale line is on the return twice. Change its quantity instead." });
      seen.add(line.saleLineId);
    }
  });

// ---- list filter (query string; anything unusable is dropped, never an error) ----
const filterDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined);
const filterText = z
  .string()
  .trim()
  .max(40)
  .optional()
  .transform((v) => v || undefined)
  .catch(undefined);

export const saleReturnFilterSchema = z.object({
  q: filterText,
  from: filterDate,
  to: filterDate,
  page: z.coerce.number().int().min(1).max(1000).catch(1),
});
