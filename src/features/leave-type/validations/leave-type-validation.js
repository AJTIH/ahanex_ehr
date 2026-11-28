import { z } from "zod";
import { YEAR_BASIS } from "@/features/leave-balance/constants/leave-balance-constants";
import { CREDIT_MODES, GENDER_RESTRICTIONS } from "@/features/leave-type/constants/leave-constants";

const code = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .pipe(z.string().min(1, "Enter a code.").max(10, "Keep the code to 10 characters.").regex(/^[A-Z0-9]+$/, "Use letters and digits only."));
const name = z.string().trim().transform((value) => value.replace(/\s+/g, " ")).pipe(z.string().min(1, "Enter a name.").max(100, "Keep the name under 100 characters."));

// The code a day of this leave shows on the attendance sheet: up to 8 capital letters, digits or hyphens; empty = none (the leave type's own code is used).
const sheetCode = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .refine((value) => value === "" || /^[A-Z0-9-]{1,8}$/.test(value), "Use up to 8 capital letters, digits or hyphens.")
  .transform((value) => (value === "" ? null : value))
  .nullable()
  .default(null);

const flags = {
  isPaid: z.boolean(),
  halfDayAllowed: z.boolean(),
  countsForWeeklyOff: z.boolean(),
  doctorsOnly: z.boolean(),
  // The day-limit rules of leave applications: an exempt type is neither counted nor limited by them; a requires-director type always goes to the Director.
  exemptFromDayLimits: z.boolean().default(false),
  requiresDirector: z.boolean().default(false),
  attendanceCode: sheetCode, // a full day of this leave
  halfDayCode: sheetCode, // half a day of this leave, the other half worked
  halfDayNoPunchCode: sheetCode, // half a day of this leave and no punch at all
  genderRestriction: z.enum(GENDER_RESTRICTIONS, { message: "Choose who can take it." }),
};

// When the unused leave of this type lapses: one common date for everyone, or each person's own service year.
const yearBasis = z.enum([YEAR_BASIS.COMMON_DATE, YEAR_BASIS.SERVICE_YEAR], { message: "Choose how the leave year is counted." });

// A new leave type defaults to the common date.
export const leaveTypeSchema = z.object({ code, name, ...flags, yearBasis: yearBasis.default(YEAR_BASIS.COMMON_DATE) });
// The code never changes after creation (other modules and the legacy import refer to it); the Active switch belongs to the edit form.
// On update an omitted yearBasis keeps the stored value (the repository only writes it when given).
export const updateLeaveTypeSchema = z.object({ name, ...flags, yearBasis: yearBasis.optional(), isActive: z.boolean() });

// One decimal at most (the column is DECIMAL(5,1)).
const oneDecimal = (value) => Math.abs(value * 10 - Math.round(value * 10)) < 1e-9;
const days = z.number({ message: "Enter the days." }).min(0, "Days cannot be negative.").max(366, "Enter at most 366 days.").refine(oneDecimal, "Use at most one decimal place.");
const optionalText = z.string().trim().max(200, "Keep the note under 200 characters.").transform((value) => (value === "" ? null : value)).nullable();

export const entitlementRowSchema = z.object({
  employmentCategoryId: z.number().int().positive(),
  daysPerYear: days,
  creditMode: z.enum(CREDIT_MODES, { message: "Choose how the days are credited." }),
  minServiceMonths: z.number({ message: "Enter the months." }).int("Enter a whole number.").min(0, "Months cannot be negative.").max(600, "Enter at most 600 months."),
  maxBalance: z.number({ message: "Enter a number or leave it empty." }).min(0, "Cannot be negative.").max(366, "Enter at most 366 days.").refine(oneDecimal, "Use at most one decimal place.").nullable(),
  lapsesAtYearEnd: z.boolean(),
  excludesEsi: z.boolean(),
  note: optionalText,
});

export const saveEntitlementsSchema = z.object({
  rows: z
    .array(entitlementRowSchema)
    .max(50)
    .refine((rows) => new Set(rows.map((row) => row.employmentCategoryId)).size === rows.length, "Each employment category can appear only once."),
  expectedUpdatedAt: z.string().min(1, "Reload the page and try again."),
});

// A row says nothing only when EVERY field is empty (no days, no credit, no note, no cap, no service wait, no lapse, no ESI exclusion): it is removed rather than stored.
export const isEmptyEntitlement = (row) =>
  row.daysPerYear === 0 &&
  row.creditMode === "NONE" &&
  !row.note &&
  (row.maxBalance === null || row.maxBalance === undefined) &&
  row.minServiceMonths === 0 &&
  row.lapsesAtYearEnd === false &&
  row.excludesEsi === false;
