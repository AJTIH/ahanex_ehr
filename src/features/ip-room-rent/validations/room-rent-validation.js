import { z } from "zod";
import { ADDONS, PAYERS, POLICIES } from "../constants/room-rent-constants.js";

const blank = (v) => v === undefined || v === null || String(v).trim() === "";
const id = (message) => z.preprocess((v) => (blank(v) ? undefined : v), z.coerce.number({ error: message }).int().positive(message));
const optionalId = z.preprocess((v) => (blank(v) ? null : v), z.coerce.number().int().positive().nullable());
const date = (message) => z.string({ error: message }).trim().regex(/^\d{4}-\d{2}-\d{2}$/, message);
const reason = z.string({ error: "Give a reason." }).trim().min(3, "Give a reason.").max(250, "Keep it within 250 characters.");

const money = (message) =>
  z
    .preprocess((v) => (blank(v) ? "0" : String(v).trim()), z.string().regex(/^\d{1,8}(\.\d{1,2})?$/, message))
    .transform((v) => Number(v).toFixed(2));

// A new rate from a date, for a payer: of one head of a room type (kind ROOM, optionally for one bed of that type), or of an add-on (kind ADDON).
export const tariffSchema = z
  .object({
    kind: z.enum(["ROOM", "ADDON"], { error: "Choose what the rate is for." }),
    roomTypeId: optionalId,
    categoryId: optionalId,
    addonCode: z.preprocess((v) => (blank(v) ? null : v), z.enum(ADDONS.map((a) => a.value)).nullable()),
    bedId: optionalId,
    payer: z.enum(PAYERS.map((p) => p.value), { error: "Choose whose rate it is." }),
    dayRate: money("Enter the rate per day in rupees, for example 2500 or 2500.50."),
    hourlyRate: money("Enter the rate per hour in rupees, for example 125."),
    effectiveFrom: date("Enter the date the rate starts."),
  })
  .superRefine((d, ctx) => {
    if (d.kind === "ROOM") {
      if (d.roomTypeId === null) ctx.addIssue({ code: "custom", path: ["roomTypeId"], message: "Choose the room type." });
      if (d.categoryId === null) ctx.addIssue({ code: "custom", path: ["categoryId"], message: "Choose the charge head." });
    } else {
      if (d.addonCode === null) ctx.addIssue({ code: "custom", path: ["addonCode"], message: "Choose the add-on." });
      if (d.bedId !== null) ctx.addIssue({ code: "custom", path: ["bedId"], message: "A bed-wise rate is only for a room type." });
    }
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

export const editRateSchema = z.object({
  rate: z.string({ error: "Enter the rate." }).trim().regex(/^\d{1,8}(\.\d{1,2})?$/, "Enter the rate, above 0.").refine((v) => Number(v) > 0, "Enter the rate, above 0."),
  reason,
});

export const discountSchema = z
  .object({
    type: z.enum(["PERCENT", "AMOUNT"], { error: "Choose percent or amount." }),
    value: z.string({ error: "Enter the discount." }).trim().regex(/^\d{1,8}(\.\d{1,2})?$/, "Enter the discount, above 0.").refine((v) => Number(v) > 0, "Enter the discount, above 0."),
    reason,
  })
  .refine((d) => d.type !== "PERCENT" || Number(d.value) <= 100, { message: "A percentage cannot be above 100.", path: ["value"] });

