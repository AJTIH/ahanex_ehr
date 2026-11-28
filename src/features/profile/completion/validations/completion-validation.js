import { z } from "zod";

// Form values arrive as text: a non-empty string is turned into a number, anything else (null, undefined, "") stays and fails.
const number = (schema) => z.preprocess((value) => (typeof value === "string" && value.trim() !== "" ? Number(value) : value), schema);

const fieldCode = z.string({ message: "Choose a field." }).trim().regex(/^[A-Z_]{2,40}$/, "Choose a field.");

// 0 = not required, 1 = Level 1 (mandatory), 2 = Level 2 (full profile).
export const setLevelSchema = z.object({
  fieldCode,
  level: number(z.number({ message: "Choose a level." }).int("Choose a level.").min(0, "Choose a level.").max(2, "Choose a level.")),
});

const days = number(z.number({ message: "Enter the number of days." }).int("Enter whole days.").min(1, "At least 1 day.").max(365, "At most 365 days."));
// The date the due dates start to apply from ("" = to everyone, whenever they joined).
const fromDate = z
  .string({ message: "Enter a date." })
  .trim()
  .refine((v) => v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v), "Enter a valid date.")
  .refine((v) => v === "" || !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), "Enter a valid date.")
  .transform((v) => (v === "" ? null : v));
export const dueDaysSchema = z.object({ level1: days, level2: days, fromDate });
