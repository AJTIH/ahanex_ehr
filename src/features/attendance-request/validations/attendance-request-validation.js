import { z } from "zod";
import { MISSING, REASON_MAX, REASON_MIN } from "@/features/attendance-request/constants/request-constants";

// Inputs of the two request forms and their actions. Shape and range only; whether a request may be sent is decided by the rules (rules/*-checks.js) and the services.

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
function isRealDate(text) {
  const match = ISO_DATE.exec(text);
  if (!match) return false;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}
const isoDate = (label) =>
  z
    .string({ message: `Choose the ${label}.` })
    .trim()
    .refine(isRealDate, "Enter a valid date.")
    .refine((value) => value >= "2000-01-01" && value <= "2100-12-31", "The date must be between 2000 and 2100.");

const reason = z
  .string({ message: "Enter the reason." })
  .trim()
  .min(REASON_MIN, `Enter the reason (at least ${REASON_MIN} characters).`)
  .max(REASON_MAX, `Keep the reason to ${REASON_MAX} characters.`);

// A time of day as the form gives it ("HH:MM", or empty when the field is not asked).
const time = z
  .string()
  .trim()
  .refine((value) => value === "" || /^([01]\d|2[0-3]):[0-5]\d$/.test(value), "Enter the time as HH:MM (24 hour).")
  .transform((value) => (value === "" ? undefined : value))
  .optional();

// A missed-punch request: the day, which punch was missed, the time the employee came and / or left, and why.
export const regularizationSchema = z.object({
  date: isoDate("day"),
  missing: z.enum(Object.values(MISSING), { message: "Say which punch you missed." }),
  claimedIn: time,
  claimedOut: time,
  reason,
});

// A one-hour permission: the working day and why.
export const oneHourSchema = z.object({
  date: isoDate("day"),
  reason,
});

export const requestIdSchema = z.coerce.number({ message: "Choose a request." }).int("Choose a request.").positive("Choose a request.");

// Cancelling an approved one-hour permission before its day: an optional reason.
export const cancelPermissionSchema = z.object({
  reason: z
    .string()
    .trim()
    .max(200, "Keep the reason to 200 characters.")
    .transform((value) => (value === "" ? undefined : value))
    .optional(),
});

const optionalYear = z.preprocess((v) => (v === "" || v == null ? undefined : v), z.coerce.number().int().min(2000).max(2100).optional());
const page = z.preprocess((v) => (v === "" || v == null ? 1 : v), z.coerce.number().int().min(1).max(10000)).default(1);

// The My requests page: a year (default: the current one) and a page of each list.
export const myRequestsQuerySchema = z.object({ year: optionalYear, regularizationPage: page, permissionPage: page });
