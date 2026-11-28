import { z } from "zod";

// Inputs of the opening-balance bulk entry (screen save and Excel confirm). Shape and size only; which rows may be saved is decided by
// rules/opening-rows.js and the bulk service, which re-check every row against the database (nothing posted by the browser is trusted).

const id = z.coerce.number({ message: "Choose the record." }).int().positive("Choose the record.");
const asOn = z.string({ message: "Choose the date of the balance." }).trim().max(10);
const note = z
  .string({ message: "Enter the reason." })
  .trim()
  .min(3, "Enter the reason (at least 3 characters).")
  .max(200, "Keep the reason to 200 characters.");
const days = z.union([z.string(), z.number()], { message: "Enter the number of days." }).transform((value) => String(value).trim());

// The screen: one row per employee with the cells typed on the page.
export const openingSaveSchema = z.object({
  asOn,
  note,
  rows: z.array(z.object({ employmentId: id, entries: z.array(z.object({ leaveTypeId: id, days })).max(100) })).max(5000, "Save at most 5,000 employees at a time."),
});

// The import: the `valid` rows of the preview, one per employee and leave type (the server uses only these three fields).
export const openingConfirmSchema = z.object({
  asOn,
  note,
  rows: z.array(z.object({ employmentId: id, leaveTypeId: id, days })).max(20000, "Confirm at most 20,000 balances at a time."),
});

export const openingSheetQuerySchema = z.object({
  organizationId: z.preprocess((v) => (v === "" || v == null ? null : v), id.nullable()).default(null),
  departmentId: z.preprocess((v) => (v === "" || v == null ? null : v), id.nullable()).default(null),
  includeChildren: z.boolean().default(true),
  q: z.string().trim().max(60).default(""),
});
