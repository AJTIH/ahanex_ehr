import { z } from "zod";
import { normalizeAmount } from "../../consultation-fee/rules/fee-rules.js";
import { MOVE_KIND_VALUES, UNIT_VALUES } from "../constants/inventory-constants.js";

const code = (max) =>
  z
    .string()
    .trim()
    .toUpperCase()
    .regex(new RegExp(`^[A-Z0-9-]{2,${max}}$`), `Enter 2 to ${max} letters, digits or hyphens, without spaces.`);
const name = z.string().trim().min(1, "Enter a name.").max(150);
const id = (message) => z.coerce.number({ error: message }).int(message).positive(message);
const optionalText = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));
const isoDate = (message) => z.string({ error: message }).regex(/^\d{4}-\d{2}-\d{2}$/, message);
const quantity = z.coerce.number({ error: "Enter the quantity." }).int("Enter a whole number.").min(1, "The quantity must be at least 1.").max(1000000, "That quantity is too large.");
const amount = (message) =>
  z
    .string({ error: message })
    .trim()
    .refine((v) => normalizeAmount(v) !== null, message)
    .transform((v) => normalizeAmount(v));

// ---- items ----
const itemShape = {
  code: code(15),
  name,
  categoryId: id("Choose the category."),
  unit: z.enum(UNIT_VALUES, { error: "Choose the unit." }),
  reorderLevel: z.coerce.number({ error: "Enter the reorder level, or 0." }).int("Enter a whole number.").min(0, "Enter 0 or more.").max(1000000),
  trackExpiry: z.boolean(),
};
export const createItemSchema = z.object(itemShape);
export const updateItemSchema = z.object({ ...itemShape, isActive: z.boolean() });

// ---- suppliers ----
const supplierShape = {
  code: code(10),
  name,
  contactName: optionalText(120),
  mobileNo: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || /^\d{10,15}$/.test(v), "Enter the mobile number in digits only."),
  email: z
    .string()
    .trim()
    .max(150)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || z.email().safeParse(v).success, "Enter a valid email address."),
  address: optionalText(250),
};
export const createSupplierSchema = z.object(supplierShape);
export const updateSupplierSchema = z.object({ ...supplierShape, isActive: z.boolean() });

// ---- purchase receipt ----
const receiptLineSchema = z.object({
  itemId: id("Choose an item."),
  batchNo: z.string({ error: "Enter the batch number." }).trim().min(1, "Enter the batch number.").max(40).toUpperCase(),
  expiryDate: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Enter the expiry date."),
  quantity,
  unitCost: amount("Enter the cost per unit, for example 12.50."),
  mrp: amount("Enter the MRP, for example 15."),
});

export const receiveStockSchema = z
  .object({
    supplierId: id("Choose the supplier."),
    supplierInvoiceNo: z.string({ error: "Enter the supplier's invoice number." }).trim().min(1, "Enter the supplier's invoice number.").max(40),
    invoiceDate: isoDate("Enter the invoice date."),
    notes: optionalText(250),
    lines: z.array(receiptLineSchema).min(1, "Add at least one item.").max(100, "A receipt can have at most 100 lines."),
  })
  .superRefine((d, ctx) => {
    const seen = new Set();
    for (const line of d.lines) {
      const key = `${line.itemId}|${line.batchNo}`;
      if (seen.has(key)) ctx.addIssue({ code: "custom", path: ["lines"], message: `Batch ${line.batchNo} of the same item is on the receipt twice. Add the quantities together.` });
      seen.add(key);
    }
  });

// ---- stock movement by hand ----
export const moveStockSchema = z.object({
  batchId: id("Choose the batch."),
  kind: z.enum(MOVE_KIND_VALUES, { error: "Choose what to do." }),
  quantity,
  reason: z.string({ error: "Give a reason." }).trim().min(3, "Give a reason.").max(250),
  // An ISSUE can go to a stockable department (its own stock goes up); empty = issued for use, as before.
  departmentId: z.preprocess((v) => (v === "" || v === null || v === undefined ? null : v), z.coerce.number().int().positive().nullable()).default(null),
});

// ---- ledger filter (query string; anything unusable is dropped, never an error) ----
export const ledgerFilterSchema = z.object({
  itemId: z.coerce.number().int().positive().optional().catch(undefined),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
});
