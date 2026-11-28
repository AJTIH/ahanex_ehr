import { z } from "zod";

// Input of a leave credit run (Process credits: preview and post). Shape and range only; whether the date is not in the future
// (the campus day, Asia/Kolkata) and which employments the actor may process are decided by leaveCreditService.

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_MIN = "2000-01-01";
const DATE_MAX = "2100-12-31";

function isRealDate(text) {
  const match = ISO_DATE.exec(text);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

const blankToNull = (value) => (value === "" || value === null || value === undefined ? null : value);

const optionalId = z.preprocess(blankToNull, z.coerce.number().int().positive().nullable());

// Empty -> null (the service then uses today).
const asOf = z.preprocess(
  (value) => blankToNull(typeof value === "string" ? value.trim() : value),
  z
    .string({ message: "Enter the as-of date." })
    .refine(isRealDate, "Enter a valid as-of date.")
    .refine((value) => value >= DATE_MIN && value <= DATE_MAX, "The as-of date must be between 2000 and 2100.")
    .nullable(),
);

export const leaveCreditRunSchema = z.object({
  organizationId: optionalId,
  departmentId: optionalId,
  employmentCategoryId: optionalId,
  employmentId: optionalId,
  asOf,
});
