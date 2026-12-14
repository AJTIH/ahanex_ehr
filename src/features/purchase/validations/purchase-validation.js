import { z } from "zod";
import { normalizeAmount } from "../../consultation-fee/rules/fee-rules.js";
import { normalizeGstRate } from "../../gst-rate/rules/gst-rate-rules.js";
import { PO_STATUS_VALUES, PO_TYPE_VALUES, RECEIPT_TYPE_VALUES } from "../constants/purchase-constants.js";

// Shape only: the business rules (state codes, over-receipt, who may do what) live in the services.

const blank = (v) => v === "" || v === null || v === undefined;
const id = (message) => z.coerce.number({ error: message }).int(message).positive(message);
// An optional id: blank -> null (never 0).
const optionalId = z.preprocess((v) => (blank(v) ? null : v), z.coerce.number().int().positive().nullable()).default(null);
const optionalText = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));
const isoDate = (message) => z.string({ error: message }).regex(/^\d{4}-\d{2}-\d{2}$/, message);
const optionalIsoDate = (message) =>
  z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), message);
const quantity = z.coerce.number({ error: "Enter the quantity." }).int("Enter a whole number.").min(1, "The quantity must be at least 1.").max(1000000, "That quantity is too large.");
// A count that may be left blank for "none": blank -> 0.
const freeQuantity = z
  .preprocess((v) => (blank(v) ? 0 : v), z.coerce.number({ error: "Enter the free quantity, or 0." }).int("Enter a whole number.").min(0, "Enter 0 or more.").max(1000000, "That quantity is too large."))
  .default(0);
const amount = (message) =>
  z
    .string({ error: message })
    .trim()
    .refine((v) => normalizeAmount(v) !== null, message)
    .transform((v) => normalizeAmount(v));
// A percent from 0 to 100 with up to 2 decimals, kept as "12.00"; blank -> "0.00".
const percent = (message) =>
  z
    .union([z.string(), z.number()])
    .optional()
    .nullable()
    .transform((v) => (blank(v) || String(v).trim() === "" ? "0" : String(v).trim()))
    .refine((v) => normalizeGstRate(v) !== null, message)
    .transform((v) => normalizeGstRate(v));

// A required percent (the GST rate): blank, null or missing is refused, never read as 0. A real 0% rate is entered as "0" and kept as "0.00".
const requiredPercent = (message) =>
  z
    .union([z.string(), z.number()], { error: message })
    .refine((v) => String(v).trim() !== "" && normalizeGstRate(v) !== null, message)
    .transform((v) => normalizeGstRate(v));

export const reasonSchema = z.string({ error: "Give a reason." }).trim().min(3, "Give a reason.").max(250, "Keep the reason within 250 characters.");

// ---- purchase order ----
export const poLineSchema = z.object({
  itemId: id("Choose an item."),
  quantity,
  unitCost: amount("Enter the cost per unit, for example 12.50."),
  discountPercent: percent("Enter the discount as a percent from 0 to 100."),
  gstRate: requiredPercent("Choose the GST rate."),
});

const poShape = {
  poType: z.enum(PO_TYPE_VALUES, { error: "Choose the type of order." }),
  supplierId: id("Choose the supplier."),
  // The store that will receive the goods (blank = Purchase's default store of the store map).
  departmentId: optionalId,
  poDate: isoDate("Enter the order date."),
  expectedDate: optionalIsoDate("Enter the expected date."),
  notes: optionalText(250),
  lines: z.array(poLineSchema).min(1, "Add at least one item.").max(100, "An order can have at most 100 lines."),
  requestId: z.uuid({ error: "The form is out of date. Reload and try again." }),
};
export const savePoSchema = z.object({ ...poShape, intent: z.enum(["DRAFT", "ISSUE"], { error: "Choose save or issue." }) });
// Editing a draft: the same fields plus the order being edited.
export const updatePoSchema = z.object({ ...poShape, poId: id("Choose the purchase order."), intent: z.enum(["DRAFT", "ISSUE"], { error: "Choose save or issue." }) });

// ---- goods receipt ----
export const grnLineSchema = poLineSchema.extend({
  // The PO line this receipt line is against (blank for a direct receipt).
  poLineId: optionalId,
  batchNo: z.string({ error: "Enter the batch number." }).trim().min(1, "Enter the batch number.").max(40).toUpperCase(),
  expiryDate: optionalIsoDate("Enter the expiry date."),
  mrp: amount("Enter the MRP, for example 15."),
  freeQuantity,
});

export const saveGrnSchema = z
  .object({
    receiptType: z.enum(RECEIPT_TYPE_VALUES, { error: "Choose the type of receipt." }),
    poId: optionalId,
    supplierId: id("Choose the supplier."),
    supplierInvoiceNo: z.string({ error: "Enter the supplier's invoice number." }).trim().min(1, "Enter the supplier's invoice number.").max(40),
    invoiceDate: isoDate("Enter the invoice date."),
    departmentId: optionalId,
    notes: optionalText(250),
    lines: z.array(grnLineSchema).min(1, "Add at least one item.").max(100, "A receipt can have at most 100 lines."),
    requestId: z.uuid({ error: "The form is out of date. Reload and try again." }),
  })
  .superRefine((d, ctx) => {
    if (d.receiptType === "PO" && d.poId === null) ctx.addIssue({ code: "custom", path: ["poId"], message: "Choose the purchase order." });
    if (d.receiptType === "DIRECT" && d.poId !== null) ctx.addIssue({ code: "custom", path: ["poId"], message: "A direct receipt has no purchase order." });
    const seen = new Set();
    for (const line of d.lines) {
      const key = `${line.itemId}|${line.batchNo}`;
      if (seen.has(key)) ctx.addIssue({ code: "custom", path: ["lines"], message: `Batch ${line.batchNo} of the same item is on the receipt twice. Add the quantities together.` });
      seen.add(key);
    }
  });

// ---- create purchase orders from the reorder list: one draft per supplier ----
export const reorderCreateSchema = z.object({
  departmentId: id("Choose the store."),
  groups: z
    .array(
      z.object({
        // blank = the items have no supplier yet: the service refuses the group and names the items.
        supplierId: optionalId,
        lines: z.array(z.object({ itemId: id("Choose an item."), quantity })).min(1, "Add at least one item.").max(100),
      }),
    )
    .min(1, "Choose at least one item to order.")
    .max(50),
  requestId: z.uuid({ error: "The form is out of date. Reload and try again." }),
});

// ---- purchase return (debit note) ----
// The supplier and the store come from the receipt on the server, never from the form. Whether a quantity is returnable, a line belongs to
// the receipt, or a receipt line appears twice is checked by the service.
export const returnLineSchema = z.object({
  receiptLineId: id("Choose the receipt line."),
  quantity,
});

export const saveReturnSchema = z.object({
  receiptId: id("Choose the goods receipt."),
  returnDate: isoDate("Enter the return date."),
  supplierCreditNoteNo: optionalText(40),
  reason: reasonSchema,
  lines: z.array(returnLineSchema).min(1, "Add at least one item to return.").max(100, "A return can have at most 100 lines."),
  requestId: z.uuid({ error: "The form is out of date. Reload and try again." }),
});

// ---- stock transfer ----
// Same store, expired batch, over on-hand and a batch twice are checked by the service (canTransfer).
export const transferLineSchema = z.object({
  batchId: id("Choose the batch."),
  quantity,
});

export const saveTransferSchema = z.object({
  fromDepartmentId: id("Choose the store to send from."),
  toDepartmentId: id("Choose the store to send to."),
  transferDate: isoDate("Enter the transfer date."),
  reason: optionalText(250),
  lines: z.array(transferLineSchema).min(1, "Add at least one batch to transfer.").max(100, "A transfer can have at most 100 lines."),
  requestId: z.uuid({ error: "The form is out of date. Reload and try again." }),
});

// ---- list filter (query string; anything unusable is dropped, never an error) ----
export const poFilterSchema = z.object({
  status: z.enum(PO_STATUS_VALUES).optional().catch(undefined),
  poType: z.enum(PO_TYPE_VALUES).optional().catch(undefined),
  supplierId: z.coerce.number().int().positive().optional().catch(undefined),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  page: z.coerce.number().int().min(1).catch(1),
});

const filterDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined);
const filterId = z.coerce.number().int().positive().optional().catch(undefined);
// Search by document number (part of it); blank -> undefined.
const filterText = z
  .string()
  .trim()
  .max(30)
  .optional()
  .transform((v) => v || undefined)
  .catch(undefined);

export const returnFilterSchema = z.object({
  supplierId: filterId,
  q: filterText,
  from: filterDate,
  to: filterDate,
  page: z.coerce.number().int().min(1).catch(1),
});

// departmentId = a store on either side of the transfer.
export const transferFilterSchema = z.object({
  departmentId: filterId,
  q: filterText,
  from: filterDate,
  to: filterDate,
  page: z.coerce.number().int().min(1).catch(1),
});
