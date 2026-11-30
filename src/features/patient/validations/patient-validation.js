import { z } from "zod";
import { consultationSchema } from "../../visit/validations/visit-validation.js";
import { cleanName, isPlausibleDob, isValidMobile, normalizeMobile } from "../rules/patient-normalize.js";

// Shape and format only (CLAUDE.md rule 4). Which category exists, who may save clinical fields and what counts as a
// duplicate are decided by the service.

const optionalText = (max) =>
  z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));

const id = z.coerce.number({ error: "Choose one." }).int("Choose one.").positive("Choose one.");

const mobile = (label) =>
  z
    .string()
    .trim()
    .refine((v) => isValidMobile(v), `Enter a 10 digit ${label}.`)
    .transform(normalizeMobile);

const optionalMobile = z
  .string()
  .trim()
  .optional()
  .nullable()
  .refine((v) => !v || isValidMobile(v), "Enter a 10 digit mobile number.")
  .transform((v) => (v ? normalizeMobile(v) : null));

const fullName = z
  .string()
  .trim()
  .min(2, "Enter the patient's name.")
  .max(120)
  .transform(cleanName);

const dateOfBirth = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date of birth.")
  .refine((v) => isPlausibleDob(v), "Enter a real date of birth (not in the future, not over 120 years ago).");

// Either the date of birth or, when only the age is known, the age in years (the service turns it into an estimated date).
const ageYears = z.coerce.number().int().min(0, "Enter the age.").max(120, "Enter the age.");

export const addressSchema = z.object({
  line1: z.string().trim().min(1, "Enter the address.").max(150),
  line2: optionalText(150),
  city: optionalText(80),
  district: optionalText(80),
  state: optionalText(80),
  pincode: z
    .string()
    .trim()
    .optional()
    .nullable()
    .refine((v) => !v || /^\d{6}$/.test(v), "Enter a 6 digit pincode.")
    .transform((v) => (v ? v : null)),
});

export const emergencyContactSchema = z.object({
  contactName: z.string().trim().min(2, "Enter the contact's name.").max(120).transform(cleanName),
  relationshipId: id,
  mobileNo: mobile("mobile number"),
});

export const allergySchema = z.object({
  allergen: z.string().trim().min(1, "Enter what the patient is allergic to.").max(150),
  reaction: optionalText(250),
  severity: z.enum(["MILD", "MODERATE", "SEVERE"]).optional().nullable().transform((v) => v ?? null),
});

const demographics = {
  fullName,
  dateOfBirth: dateOfBirth.optional().nullable(),
  ageYears: ageYears.optional().nullable(),
  gender: z.enum(["MALE", "FEMALE", "OTHER"], { error: "Choose the gender." }),
  mobileNo: mobile("mobile number"),
  altMobileNo: optionalMobile,
  email: z
    .string()
    .trim()
    .max(150)
    .optional()
    .nullable()
    .refine((v) => !v || z.email().safeParse(v).success, "Enter a valid email address.")
    .transform((v) => (v ? v : null)),
  categoryId: id,
  address: addressSchema,
  emergencyContact: emergencyContactSchema.optional().nullable(),
};

const needsBirthInfo = (d) => Boolean(d.dateOfBirth) || (d.ageYears !== undefined && d.ageYears !== null);
const BIRTH_MESSAGE = { message: "Enter the date of birth, or the age if the date is not known.", path: ["dateOfBirth"] };

// Registering: the clinical parts (allergies, history) are optional and need their own right; confirmDuplicate is the user
// saying "register anyway" after seeing a strong duplicate match.
export const registerPatientSchema = z
  .object({
    ...demographics,
    allergies: z.array(allergySchema).max(30).optional().default([]),
    medicalHistory: z.string().trim().max(4000).optional().nullable().transform((v) => (v ? v : null)),
    confirmDuplicate: z.boolean().optional().default(false),
    // Book the consultation (doctor, session, token or slot, payment) together with the registration, in the same transaction.
    // Required: a registration always books the first consultation, so the registration fee and the first visit are always recorded.
    // (null counts as missing; a key that is absent must fail too, which a refine on an optional key would not do)
    consultation: z.preprocess((v) => v ?? undefined, consultationSchema),
  })
  .refine(needsBirthInfo, BIRTH_MESSAGE);

// Editing demographics, address and the primary emergency contact.
// removeEmergencyContact: the user asked to take the primary contact off the record (a blank contact alone leaves it unchanged).
export const updatePatientSchema = z
  .object({ ...demographics, removeEmergencyContact: z.boolean().optional().default(false) })
  .refine(needsBirthInfo, BIRTH_MESSAGE);

// Which district's cities / towns the address boxes ask for (the names the form holds).
export const addressDistrictSchema = z.object({ state: z.string().trim().min(1).max(150), district: z.string().trim().min(1).max(150) });

// A pincode typed in the address box (the same rule as the address itself: 6 digits, not starting with 0).
export const addressPincodeSchema = z.object({ pincode: z.string().trim().regex(/^[1-9]\d{5}$/, "Enter a 6 digit pincode.") });

// The live duplicate panel only needs these.
export const duplicateCheckSchema = z
  .object({
    fullName,
    mobileNo: mobile("mobile number"),
    dateOfBirth: dateOfBirth.optional().nullable(),
    ageYears: ageYears.optional().nullable(),
    excludePatientId: id.optional().nullable(), // editing: the patient being edited is not a duplicate of itself
  })
  .refine(needsBirthInfo, BIRTH_MESSAGE);

export const medicalHistorySchema = z.object({
  medicalHistory: z.string().trim().max(4000).optional().nullable().transform((v) => (v ? v : null)),
});

export const updateAllergySchema = allergySchema.extend({ isActive: z.boolean() });

// A reason is required to deactivate (it goes to the audit trail); reactivating needs none.
export const setActiveSchema = z
  .object({ isActive: z.boolean(), reason: z.string().trim().max(250).optional().nullable() })
  .refine((d) => d.isActive || (d.reason && d.reason.length >= 3), { message: "Give a reason for deactivating the patient.", path: ["reason"] });

export const searchSchema = z.object({
  q: z.string().trim().max(60).default(""),
  status: z.enum(["active", "inactive", "all"]).default("active"),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
