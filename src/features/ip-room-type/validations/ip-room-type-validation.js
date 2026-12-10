import { z } from "zod";

const blank = (v) => v === undefined || v === null || String(v).trim() === "";

// Money arrives as text from a form; it is kept as a 2-decimal text, never a float.
const money = (message) =>
  z
    .preprocess((v) => (blank(v) ? "0" : String(v).trim()), z.string().regex(/^\d{1,8}(\.\d{1,2})?$/, message))
    .transform((v) => Number(v).toFixed(2));

const rate = z.object({
  categoryId: z.preprocess((v) => (blank(v) ? undefined : v), z.coerce.number({ error: "Choose the charge head." }).int().positive("Choose the charge head.")),
  dayRate: money("Enter the day rate as an amount, for example 3000.00."),
  hourlyRate: money("Enter the hourly rate as an amount, for example 125.00."),
});

const rates = z
  .array(rate, { error: "Add at least the room rent rate." })
  .min(1, "Add at least the room rent rate.")
  .max(30, "Keep it within 30 charge heads.")
  .refine((list) => new Set(list.map((r) => r.categoryId)).size === list.length, "Each charge head can appear once.");

const common = {
  name: z.string({ error: "Enter the room type name." }).trim().min(1, "Enter the room type name.").max(100, "Keep it within 100 characters."),
  shortName: z.string({ error: "Enter the short name." }).trim().min(1, "Enter the short name.").max(20, "Keep it within 20 characters."),
  isIcu: z.boolean().default(false),
  effectiveFrom: z.string({ error: "Choose the date the rates apply from." }).regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date the rates apply from."),
  rates,
};

export const createRoomTypeSchema = z.object({
  code: z.string({ error: "Enter the room type code." }).trim().min(1, "Enter the room type code.").max(20, "Keep it within 20 characters.").transform((v) => v.toUpperCase()),
  ...common,
});

// The code is fixed once the room type exists.
export const updateRoomTypeSchema = z.object({ ...common, isActive: z.boolean().default(true) });
