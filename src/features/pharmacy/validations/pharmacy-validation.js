import { z } from "zod";
import { discountSchema } from "../../billing/validations/bill-validation.js";
import { paymentSchema } from "../../visit/validations/visit-validation.js";

// The cancel, extra-payment and later-refund forms are the same as a bill's: re-exported so the pharmacy names its own contract in one place.
export { addPaymentsSchema, cancelBillSchema as cancelSaleSchema, refundSchema } from "../../billing/validations/bill-validation.js";

const optionalText = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

const id = z.coerce.number().int().positive();

// One line of a sale. The RATE IS NOT SENT: the server takes it from the batch (its MRP). A line is for one batch of one item.
const lineSchema = z.object({
  batchId: z.coerce.number({ error: "Choose the batch." }).int().positive("Choose the batch."),
  quantity: z.coerce.number({ error: "Enter the quantity." }).int("Enter a whole number.").min(1, "The quantity must be at least 1.").max(100000, "That quantity is too large."),
  discount: discountSchema,
  discountReason: optionalText(150),
  prescriptionId: id.optional().nullable().transform((v) => v ?? null),
});

// A sale: for a registered patient from a completed consultation (consultationId + patientId), or a counter sale (optionally a patient, or a
// typed customer name and mobile number). Any discount needs a reason. `payments` are what was received at the sale (optional).
export const createSaleSchema = z
  .object({
    patientId: id.optional().nullable().transform((v) => v ?? null),
    consultationId: id.optional().nullable().transform((v) => v ?? null),
    customerName: optionalText(120),
    customerMobile: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((v) => (v ? v : null))
      .refine((v) => v === null || /^\d{10,15}$/.test(v), "Enter the mobile number in digits only."),
    lines: z.array(lineSchema).min(1, "Add at least one medicine.").max(50, "A sale can have at most 50 lines."),
    discount: discountSchema,
    discountReason: optionalText(150),
    payments: z.array(paymentSchema).max(5).optional().default([]),
  })
  .superRefine((d, ctx) => {
    if (d.consultationId !== null && d.patientId === null) ctx.addIssue({ code: "custom", path: ["patientId"], message: "A prescription sale needs the patient." });
    const seen = new Set();
    d.lines.forEach((line, index) => {
      if (seen.has(line.batchId)) ctx.addIssue({ code: "custom", path: ["lines"], message: "A batch is on the sale twice. Change its quantity instead." });
      seen.add(line.batchId);
      if (line.discount && !line.discountReason) ctx.addIssue({ code: "custom", path: ["lines", index, "discountReason"], message: `Line ${index + 1}: give a reason for the discount.` });
      if (line.prescriptionId !== null && d.consultationId === null) ctx.addIssue({ code: "custom", path: ["lines", index, "prescriptionId"], message: "A prescription line needs the prescription sale." });
    });
    if (d.discount && !d.discountReason) ctx.addIssue({ code: "custom", path: ["discountReason"], message: "Give a reason for the sale discount." });
  })
  // A registered patient's sale carries no typed customer; a reason without a discount is dropped.
  .transform((d) => ({
    ...(d.patientId === null ? d : { ...d, customerName: null, customerMobile: null }),
    lines: d.lines.map((l) => ({ ...l, discountReason: l.discount ? l.discountReason : null })),
    discountReason: d.discount ? d.discountReason : null,
  }));
