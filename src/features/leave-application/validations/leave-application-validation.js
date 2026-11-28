import { z } from "zod";
import { SESSIONS } from "@/features/leave-application/constants/leave-application-constants";
import { FLAG_FILTER_OPTIONS } from "@/features/leave-application/constants/leave-filters";

// Inputs of the leave application screens and actions. Shape and range only; whether an application may be sent is decided by the rules and the service.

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

const id = z.coerce.number({ message: "Choose a record." }).int("Choose a record.").positive("Choose a record.");

// One application. `employmentId` is only for HR applying on behalf of someone (omitted = the signed-in person's own employment).
export const applyLeaveSchema = z.object({
  employmentId: id.optional(),
  leaveTypeId: id,
  from: isoDate("first day"),
  to: isoDate("last day"),
  session: z.enum(SESSIONS, { message: "Choose full day or half day." }).default("FULL"),
  reason: z.string({ message: "Enter the reason." }).trim().min(3, "Enter the reason (at least 3 characters).").max(500, "Keep the reason to 500 characters."),
  sanctionNote: z
    .string()
    .trim()
    .max(200, "Keep this to 200 characters.")
    .refine((value) => value === "" || value.length >= 3, "Enter at least 3 characters.")
    .transform((value) => (value === "" ? undefined : value))
    .optional(),
});

export const applicationIdSchema = id;

// Cancelling an approved leave. The service decides whether a reason is required (after the leave started it is).
export const cancelLeaveSchema = z.object({
  reason: z
    .string()
    .trim()
    .max(200, "Keep the reason to 200 characters.")
    .transform((value) => (value === "" ? undefined : value))
    .optional(),
});
export const CANCEL_REASON_MIN = 3;

const optionalYear = z.preprocess((v) => (v === "" || v == null ? undefined : v), z.coerce.number().int().min(2000).max(2100).optional());
export const myLeaveQuerySchema = z.object({
  year: optionalYear,
  page: z.preprocess((v) => (v === "" || v == null ? 1 : v), z.coerce.number().int().min(1).max(10000)).default(1),
});

const blankToUndefined = (v) => (v === "" || v == null ? undefined : v);
const optionalId = z.preprocess(blankToUndefined, id.optional());
const optionalMonth = z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(12).optional());
const optionalFlag = z.preprocess(blankToUndefined, z.enum(FLAG_FILTER_OPTIONS.map((option) => option.value)).optional());
const isOn = (v) => v === true || v === "1" || v === "true" || v === "on";

// The Applications list: status, year and search as before; the follow-up filters of release LR4: leave type, month (inside the year), department (with its child
// departments unless includeChildren is off), one rule flag, and "overdue only" (waiting longer than the approval days at its step). `allYears` = the year filter is
// switched off; "overdue only" also ignores the year unless one was chosen (an application waiting since December for a January leave is still overdue).
export const applicationListSchema = z.object({
  status: z.enum(["PENDING", "APPROVED", "REJECTED", "RETURNED", "WITHDRAWN", "CANCELLED"]).optional(),
  year: optionalYear,
  allYears: z.preprocess(isOn, z.boolean()),
  leaveTypeId: optionalId,
  month: optionalMonth,
  departmentId: optionalId,
  includeChildren: z.preprocess((v) => !(v === false || v === "0" || v === "false"), z.boolean()),
  flag: optionalFlag,
  overdue: z.preprocess(isOn, z.boolean()),
  q: z.string().trim().max(60).default(""),
  page: z.preprocess((v) => (v === "" || v == null ? 1 : v), z.coerce.number().int().min(1).max(10000)).default(1),
  pageSize: z.preprocess((v) => (v === "" || v == null ? 25 : v), z.coerce.number().int().min(1).max(100)).default(25),
});
