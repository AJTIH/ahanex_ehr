import { z } from "zod";
import { SURGERY_CHARGES } from "../constants/surgery-constants.js";

const blank = (v) => v === undefined || v === null || String(v).trim() === "";

// Money as typed: blank means 0.
const money = z.preprocess(
  (v) => (blank(v) ? "0" : String(v).trim()),
  z.string().regex(/^\d{1,8}(\.\d{1,2})?$/, "Enter the charge in rupees, for example 5000 or 5000.50."),
);
const charges = Object.fromEntries(SURGERY_CHARGES.map((c) => [c.key, money]));
const anyCharge = (d) => SURGERY_CHARGES.some((c) => Number(d[c.key]) > 0);
const NO_CHARGE = { message: "Enter at least one charge above 0.", path: [SURGERY_CHARGES[0].key] };

const name = z.string({ error: "Enter the surgery name." }).trim().min(1, "Enter the surgery name.").max(120, "Keep it within 120 characters.");

export const createSurgerySchema = z
  .object({
    code: z.string({ error: "Enter the code." }).trim().min(1, "Enter the code.").max(10, "Keep it within 10 characters.").transform((v) => v.toUpperCase()),
    name,
    ...charges,
    isActive: z.boolean().default(true),
  })
  .refine(anyCharge, NO_CHARGE);

// The code is fixed once the surgery exists.
export const updateSurgerySchema = z.object({ name, ...charges, isActive: z.boolean().default(true) }).refine(anyCharge, NO_CHARGE);

const optionalId = z.preprocess((v) => (blank(v) ? null : v), z.coerce.number().int().positive().nullable());
const optional = (pattern, message) => z.preprocess((v) => (blank(v) ? null : v), z.string().trim().regex(pattern, message).nullable());

// One surgery of an admission, with the charges as agreed for this patient. Date and time blank = now.
export const enterSurgerySchema = z
  .object({
    requestId: z.uuid({ error: "Reload the page and try again." }),
    surgeryId: z.coerce.number({ error: "Choose the surgery." }).int().positive("Choose the surgery."),
    surgeonId: z.preprocess((v) => (blank(v) ? undefined : v), z.coerce.number({ error: "Choose the surgeon." }).int().positive("Choose the surgeon.")),
    anaesthetistId: optionalId,
    performedDate: optional(/^\d{4}-\d{2}-\d{2}$/, "Enter the date."),
    performedTime: optional(/^\d{2}:\d{2}$/, "Enter the time."),
    ...charges,
  })
  .refine(anyCharge, NO_CHARGE)
  .refine((d) => (d.performedDate === null) === (d.performedTime === null), { message: "Enter both the date and the time, or leave both blank." });
