import { z } from "zod";
import { normalizeAmount } from "../../consultation-fee/rules/fee-rules.js";
import { normalizeGstRate } from "../../gst-rate/rules/gst-rate-rules.js";
import { MOVE_KIND_VALUES, UNIT_VALUES } from "../constants/inventory-constants.js";
import { isValidGstin } from "../rules/stock-rules.js";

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

// Optional upper-case text: blank -> null; otherwise it must match `test`.
const optionalCode = (test, message) =>
  z
    .string()
    .trim()
    .toUpperCase()
    .optional()
    .nullable()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || test(v), message);

// ---- GST registration (suppliers and the campus) ----
export const gstinSchema = optionalCode(isValidGstin, "Enter a valid 15-character GSTIN, for example 32AABCU9603R1ZM.");
export const stateCodeSchema = optionalCode((v) => /^\d{2}$/.test(v), "Enter the two-digit GST state code, for example 32.");
// When both are given, the state code must be the GSTIN's first two digits.
export const refineStateMatchesGstin = (d, ctx) => {
  if (d.gstin && d.stateCode && d.gstin.slice(0, 2) !== d.stateCode) {
    ctx.addIssue({ code: "custom", path: ["stateCode"], message: `The state code must match the GSTIN (${d.gstin.slice(0, 2)}).` });
  }
};

// An optional whole number the form leaves blank for "not set": blank -> 0.
const optionalCount = (message) =>
  z.preprocess((v) => (v === "" || v === null || v === undefined ? 0 : v), z.coerce.number({ error: message }).int("Enter a whole number.").min(0, "Enter 0 or more.").max(1000000)).default(0);
const optionalId = z.preprocess((v) => (v === "" || v === null || v === undefined ? null : v), z.coerce.number().int().positive().nullable()).default(null);

// ---- items ----
const itemShape = {
  code: code(15),
  name,
  categoryId: id("Choose the category."),
  unit: z.enum(UNIT_VALUES, { error: "Choose the unit." }),
  reorderLevel: z.coerce.number({ error: "Enter the reorder level, or 0." }).int("Enter a whole number.").min(0, "Enter 0 or more.").max(1000000),
  trackExpiry: z.boolean(),
  // HSN code of the goods: 4, 6 or 8 digits.
  hsnCode: optionalCode((v) => /^(\d{4}|\d{6}|\d{8})$/.test(v), "Enter the HSN code: 4, 6 or 8 digits."),
  // The GST % a receipt line of this item starts with (an active rate of the GST rates master, checked by the service).
  defaultGstRate: z
    .union([z.string(), z.number()])
    .optional()
    .nullable()
    .transform((v) => (v === undefined || v === null || String(v).trim() === "" ? null : String(v).trim()))
    .refine((v) => v === null || normalizeGstRate(v) !== null, "Choose the default GST rate.")
    .transform((v) => (v === null ? null : normalizeGstRate(v))),
  reorderQuantity: optionalCount("Enter the reorder quantity, or 0."),
  // A supplier of the same campus (checked by the service).
  preferredSupplierId: optionalId,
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
  gstin: gstinSchema,
  pan: optionalCode((v) => /^[A-Z]{5}\d{4}[A-Z]$/.test(v), "Enter a valid 10-character PAN, for example AABCU9603R."),
  stateCode: stateCodeSchema,
  drugLicenceNo: optionalText(40),
  paymentTerms: optionalText(60),
};
export const createSupplierSchema = z.object(supplierShape).superRefine(refineStateMatchesGstin);
export const updateSupplierSchema = z.object({ ...supplierShape, isActive: z.boolean() }).superRefine(refineStateMatchesGstin);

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
  // The GST % of the batch (the pharmacy sale takes it from here), 0 when the medicine has none. Kept as "5.00"; the service checks
  // that it is an active rate of the GST rates master (gstRateService.assertUsable).
  gstRate: z
    .union([z.string(), z.number()])
    .optional()
    .nullable()
    .transform((x) => (x === undefined || x === null || String(x).trim() === "" ? "0" : String(x).trim()))
    .refine((x) => normalizeGstRate(x) !== null, "Choose the GST rate.")
    .transform((x) => normalizeGstRate(x)),
});

export const receiveStockSchema = z
  .object({
    supplierId: id("Choose the supplier."),
    supplierInvoiceNo: z.string({ error: "Enter the supplier's invoice number." }).trim().min(1, "Enter the supplier's invoice number.").max(40),
    invoiceDate: isoDate("Enter the invoice date."),
    notes: optionalText(250),
    // The store the goods go into (blank = Purchase's default store of the store map). The screen sends none in this slice.
    departmentId: z.preprocess((v) => (v === "" || v === null || v === undefined ? null : v), z.coerce.number().int().positive().nullable()).default(null),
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
  // The store the stock is issued from or adjusted in (a department with is_store = 1).
  fromDepartmentId: id("Choose the store."),
  kind: z.enum(MOVE_KIND_VALUES, { error: "Choose what to do." }),
  quantity,
  reason: z.string({ error: "Give a reason." }).trim().min(3, "Give a reason.").max(250),
  // An ISSUE can go to another store (a transfer: that store's stock goes up); empty = issued for use, as before.
  departmentId: z.preprocess((v) => (v === "" || v === null || v === undefined ? null : v), z.coerce.number().int().positive().nullable()).default(null),
});

// ---- ledger filter (query string; anything unusable is dropped, never an error) ----
export const ledgerFilterSchema = z.object({
  itemId: z.coerce.number().int().positive().optional().catch(undefined),
  departmentId: z.coerce.number().int().positive().optional().catch(undefined),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
});
