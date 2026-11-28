import { z } from "zod";

// Inputs of the leave ledger writes (opening balance, adjustment, carry-forward, lapse) and of the balance list. Shape and range
// only; whether a row may be written is decided by leaveLedgerService. Days travel as decimal TEXT with at most one decimal place
// ("2.5", "-1", "12.0") and are turned into integer tenths by daysToTenths(), so no float ever reaches a stored sum.

const DAYS_TEXT = /^-?\d{1,3}(\.\d)?$/; // |days| <= 999.9, one decimal at most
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

// "2.5" -> 25, "-1" -> -10, "0.0" -> 0. Exact: parsed digit by digit, never through a float. Expects text DAYS_TEXT accepts.
export function daysToTenths(text) {
  const value = String(text).trim();
  if (!DAYS_TEXT.test(value)) throw new Error("daysToTenths: not a days value with at most one decimal place");
  const negative = value.startsWith("-");
  const [whole, fraction = "0"] = (negative ? value.slice(1) : value).split(".");
  const tenths = Number(whole) * 10 + Number(fraction);
  return negative ? -tenths : tenths;
}

// A number (from a numeric input) or text; a number is read through its shortest text form, so 0.1 + 0.2 is refused.
const daysText = z
  .union([z.number(), z.string()], { message: "Enter the number of days." })
  .transform((value) => (typeof value === "number" ? String(value) : value.trim()))
  .refine((text) => DAYS_TEXT.test(text), "Enter days with at most one decimal place, up to 999.9 (for example 2.5).");

// A failed format check does not stop later refinements, so these re-test the format before converting.
const positiveDays = daysText.refine((text) => !DAYS_TEXT.test(text) || daysToTenths(text) > 0, "Enter more than 0 days.");
const nonZeroDays = daysText.refine((text) => !DAYS_TEXT.test(text) || daysToTenths(text) !== 0, "Enter a number of days other than 0.");

const isoDate = (label) =>
  z
    .string({ message: `Choose the ${label}.` })
    .trim()
    .refine(isRealDate, "Enter a valid date.")
    .refine((value) => value >= DATE_MIN && value <= DATE_MAX, "The date must be between 2000 and 2100.");

const note = z
  .string({ message: "Enter the reason." })
  .trim()
  .min(3, "Enter the reason (at least 3 characters).")
  .max(200, "Keep the reason to 200 characters.");

const leaveTypeId = z.coerce.number({ message: "Choose a leave type." }).int("Choose a leave type.").positive("Choose a leave type.");

export const employmentIdSchema = z.coerce.number().int().positive();

export const openingBalanceSchema = z.object({
  leaveTypeId,
  days: positiveDays,
  effectiveOn: isoDate("date of the balance"),
  note,
});

// Several opening balances of ONE employee at once (the bulk screen / Excel import): one date and reason, a few leave types.
export const openingBulkSchema = z.object({
  asOn: isoDate("date of the balance"),
  note,
  entries: z.array(z.object({ leaveTypeId, days: positiveDays })).min(1, "Enter at least one balance.").max(100, "Enter at most 100 balances for one employee."),
});

export const adjustSchema = z.object({
  leaveTypeId,
  days: nonZeroDays,
  effectiveOn: isoDate("date of the adjustment"),
  note,
});

export const carryForwardSchema = z.object({
  leaveTypeId,
  cycleStart: isoDate("leave year"),
  days: positiveDays,
  note,
});

export const lapseAwaitingSchema = z.object({
  leaveTypeId,
  cycleStart: isoDate("leave year"),
  note,
});

const optionalId = z.preprocess((value) => (value === "" || value === null || value === undefined ? null : value), z.coerce.number().int().positive().nullable());

// The Balances list: page / pageSize are clamped by the service; a bad filter value is refused.
export const balanceListSchema = z.object({
  organizationId: optionalId,
  departmentId: optionalId,
  categoryId: optionalId,
  search: z.preprocess((value) => (value == null ? "" : value), z.string().trim().max(60, "Keep the search to 60 characters.")),
});
