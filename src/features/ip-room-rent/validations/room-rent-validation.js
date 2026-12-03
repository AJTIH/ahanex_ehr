import { z } from "zod";
import { ADDONS, BED_CATEGORIES, PAYERS, POLICIES, TARIFF_ITEMS } from "../constants/room-rent-constants.js";

const blank = (v) => v === undefined || v === null || String(v).trim() === "";
const id = (message) => z.preprocess((v) => (blank(v) ? undefined : v), z.coerce.number({ error: message }).int().positive(message));
const optionalId = z.preprocess((v) => (blank(v) ? null : v), z.coerce.number().int().positive().nullable());
const date = (message) => z.string({ error: message }).trim().regex(/^\d{4}-\d{2}-\d{2}$/, message);
const reason = z.string({ error: "Give a reason." }).trim().min(3, "Give a reason.").max(250, "Keep it within 250 characters.");

// A new rate: for a bed category or an add-on (item), or for one bed of a category (bedId), for a payer, from a date.
export const tariffSchema = z.object({
  itemCode: z.enum(TARIFF_ITEMS.map((i) => i.value), { error: "Choose the bed category or the add-on." }),
  bedId: optionalId,
  payer: z.enum(PAYERS.map((p) => p.value), { error: "Choose whose rate it is." }),
  rate: z
    .string({ error: "Enter the daily rate." })
    .trim()
    .regex(/^\d{1,8}(\.\d{1,2})?$/, "Enter the rate in rupees, for example 2500 or 2500.50.")
    .transform((v) => Number(v).toFixed(2)),
  effectiveFrom: date("Enter the date the rate starts."),
});

export const policySchema = z.object({
  policy: z.enum(POLICIES.map((p) => p.value), { error: "Choose how the day is counted." }),
  cutoffTime: z.string({ error: "Enter the cut-off time." }).trim().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter the time as HH:MM."),
});

export const addonSchema = z.object({
  admissionId: id("Choose the admission."),
  code: z.enum(ADDONS.map((a) => a.value), { error: "Choose the add-on." }),
  fromDate: date("Enter the date it starts."),
});

export const cancelChargeSchema = z.object({ reason });

export const discountSchema = z
  .object({
    type: z.enum(["PERCENT", "AMOUNT"], { error: "Choose percent or amount." }),
    value: z.string({ error: "Enter the discount." }).trim().regex(/^\d{1,8}(\.\d{1,2})?$/, "Enter the discount, above 0.").refine((v) => Number(v) > 0, "Enter the discount, above 0."),
    reason,
  })
  .refine((d) => d.type !== "PERCENT" || Number(d.value) <= 100, { message: "A percentage cannot be above 100.", path: ["value"] });

export { BED_CATEGORIES };
