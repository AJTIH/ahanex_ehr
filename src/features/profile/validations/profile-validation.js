import { z } from "zod";
import { campusToday } from "@/features/employee/rules/termRules";
import { GENDERS, LANGUAGE_CODES, MARITAL_STATUSES, VERIFICATION_STATUSES } from "@/features/profile/lib/profile-constants";

// Shape and format only. Which master rows are allowed, scope and the optimistic lock are the service's job.

export const isBlank = (value) => value === undefined || value === null || (typeof value === "string" && value.trim() === "");
export const blankToNull = (value) => (isBlank(value) ? null : value);

// Text: trimmed, blank = nothing (stored as NULL).
export const text = (max, message) =>
  z.preprocess((value) => (isBlank(value) ? null : String(value).trim()), z.string().max(max, message ?? `Use at most ${max} characters.`).nullable());

export const optionalId = z.preprocess(blankToNull, z.coerce.number({ message: "Choose a value from the list." }).int("Choose a value from the list.").positive("Choose a value from the list.").nullable());

export const choice = (values, message) => z.preprocess(blankToNull, z.enum(values, { message }).nullable());

export const flag = z.preprocess(
  (value) => {
    if (value === true || value === "true" || value === 1 || value === "1" || value === "on") return true;
    if (value === false || value === "false" || value === 0 || value === "0" || isBlank(value)) return false;
    return value;
  },
  z.boolean({ message: "Choose yes or no." }),
);

const MIN_DAY = "1900-01-01";
// A calendar day as the browser's date field sends it: a real date, not before 1900 and not after today (campus time).
const dateOfBirth = z.preprocess(
  blankToNull,
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date of birth.")
    .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value, "Enter a real date.")
    .refine((value) => value >= MIN_DAY, "The date of birth cannot be before 1 January 1900.")
    .refine((value) => value <= campusToday(), "The date of birth cannot be in the future.")
    .nullable(),
);

export const mobile = z.preprocess((value) => (isBlank(value) ? null : String(value).trim()), z.string().regex(/^\+?[0-9 ]{7,20}$/, "Enter a valid mobile number.").max(20, "Enter a valid mobile number.").nullable());
const phone = z.preprocess((value) => (isBlank(value) ? null : String(value).trim()), z.string().regex(/^\+?[0-9 ]{7,20}$/, "Enter a valid phone number.").max(20, "Enter a valid phone number.").nullable());
const email = z.preprocess((value) => (isBlank(value) ? null : String(value).trim()), z.string().max(190, "Use at most 190 characters.").email("Enter a valid email address.").nullable());
const pincode = z.preprocess((value) => (isBlank(value) ? null : String(value).trim()), z.string().regex(/^[0-9]{6}$/, "Enter a 6-digit PIN code.").nullable());

// The person a call is about: digits only (so "5abc" is refused, never read as 5 or NaN), a positive whole number. Returns the number.
export const personIdSchema = z.preprocess(
  (value) => (typeof value === "string" ? (/^\d+$/.test(value.trim()) ? Number(value.trim()) : Number.NaN) : value),
  z.number({ message: "Choose a valid person." }).int("Choose a valid person.").positive("Choose a valid person.").max(Number.MAX_SAFE_INTEGER, "Choose a valid person."),
);

// The token the page loaded with: an ISO time with milliseconds, or nothing when the section was never saved.
export const expectedUpdatedAt = z.preprocess(blankToNull, z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, "Reload the page and try again.").nullable());

export const savePersonalSchema = z.object({
  dateOfBirth,
  gender: choice(GENDERS, "Choose a gender from the list."),
  maritalStatus: choice(MARITAL_STATUSES, "Choose a marital status from the list."),
  spouseOrGuardian: text(150),
  bloodGroupId: optionalId,
  religionId: optionalId,
  nationalityId: optionalId,
  gradeId: optionalId,
  isDoctor: flag,
  doctorTypeId: optionalId,
  noticePeriodDays: z.preprocess(
    blankToNull,
    z.coerce.number({ message: "Enter the notice period in days." }).int("Enter whole days.").min(0, "The notice period cannot be negative.").max(365, "The notice period cannot be more than 365 days.").nullable(),
  ),
  remarks: text(500, "Remarks can have at most 500 characters."),
  expectedUpdatedAt,
});

const ADDRESS_FIELDS = ["line1", "line2", "pincode", "stateId", "districtId", "localityId"];
// An address with every field blank means "nothing to change" (an existing address is never deleted).
const blankAddressToNull = (value) => (isBlank(value) || (typeof value === "object" && ADDRESS_FIELDS.every((field) => isBlank(value[field]))) ? null : value);

export const addressSchema = z.preprocess(
  blankAddressToNull,
  z
    .object({
      line1: z.string({ message: "Enter address line 1." }).trim().min(1, "Enter address line 1.").max(150, "Use at most 150 characters."),
      line2: text(150),
      pincode,
      stateId: optionalId,
      districtId: optionalId,
      localityId: optionalId,
    })
    .nullable(),
);

export const saveContactSchema = z.object({
  mobileNo: mobile,
  email,
  phone,
  secondaryPhone: phone,
  permanent: addressSchema,
  present: addressSchema,
  sameAsPermanent: flag,
  expectedUpdatedAt,
});

const languageRow = z
  .object({
    code: z.enum(LANGUAGE_CODES, { message: "Choose a language from the list." }),
    otherName: text(60, "Use at most 60 characters."),
    canRead: flag,
    canWrite: flag,
    canSpeak: flag,
  })
  .refine((row) => row.code !== "OTHER" || row.otherName, { message: "Enter the name of the language.", path: ["otherName"] });

export const saveLanguagesSchema = z.object({
  languages: z
    .array(languageRow, { message: "Send the list of languages." })
    .max(LANGUAGE_CODES.length, "Too many languages.")
    .refine((rows) => new Set(rows.map((row) => row.code)).size === rows.length, "Each language can be listed only once."),
  expectedUpdatedAt,
});

export const saveVerificationSchema = z.object({
  required: flag,
  status: choice(VERIFICATION_STATUSES, "Choose a status from the list."),
  remarks: text(500, "Remarks can have at most 500 characters."),
  secondLevelRequired: flag,
  secondLevelStatus: choice(VERIFICATION_STATUSES, "Choose a status from the list."),
  secondLevelRemarks: text(500, "Remarks can have at most 500 characters."),
  expectedUpdatedAt,
});
