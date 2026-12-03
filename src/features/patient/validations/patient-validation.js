import { z } from "zod";
import { consultationSchema } from "../../visit/validations/visit-validation.js";
import { cleanName, isPlausibleDob, isValidMobile, normalizeMobile } from "../rules/patient-normalize.js";
import { ID_FIELDS, MAX_NEW_DOCUMENTS, OTHER_ID_TYPES, PATIENT_DOCUMENT_TYPES } from "../constants/patient-constants.js";

const OTHER_ID_VALUES = OTHER_ID_TYPES.map((t) => t.value);
const DOCUMENT_TYPE_VALUES = PATIENT_DOCUMENT_TYPES.map((t) => t.value);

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

// Spaces and hyphens in a typed number are ignored ("1234 5678 9012", "12-3456-7890-1234").
const digitsOnly = (v) => String(v ?? "").replace(/[\s-]+/g, "");
const optionalNumber = (pattern, message) =>
  z
    .string()
    .optional()
    .nullable()
    .transform((v) => digitsOnly(v))
    .refine((v) => v === "" || pattern.test(v), message)
    .transform((v) => (v === "" ? null : v));

// Statutory identifiers (all optional). A blank value means "not given" (on edit: keep what is stored; to take one off the record use clearIds).
export const patientIdsSchema = z
  .object({
    aadhaar: optionalNumber(/^[2-9]\d{11}$/, "Enter the 12 digit Aadhaar number."),
    abha: optionalNumber(/^\d{14}$/, "Enter the 14 digit ABHA number."),
    otherIdType: z.preprocess((v) => (v === "" ? null : v), z.enum(OTHER_ID_VALUES).optional().nullable()).transform((v) => v ?? null),
    otherIdNo: z
      .string()
      .optional()
      .nullable()
      .transform((v) => String(v ?? "").replace(/\s+/g, "").toUpperCase())
      .refine((v) => v === "" || /^[A-Z0-9/-]{5,30}$/.test(v), "Enter a valid ID number (5 to 30 letters or digits).")
      .transform((v) => (v === "" ? null : v)),
  })
  .superRefine((d, ctx) => {
    if (d.otherIdNo && !d.otherIdType) ctx.addIssue({ code: "custom", path: ["otherIdType"], message: "Choose the type of this ID." });
  });

// Files already uploaded to the file engine (purpose PATIENT_DOCUMENT) that this save attaches to the patient.
export const newDocumentsSchema = z
  .array(
    z.object({
      fileId: id,
      docType: z.enum(DOCUMENT_TYPE_VALUES, { error: "Choose what this document is." }),
      title: optionalText(150),
    }),
  )
  .max(MAX_NEW_DOCUMENTS, `Attach at most ${MAX_NEW_DOCUMENTS} documents at a time.`)
  .optional()
  .default([]);

// Reference documents: files saved with the visit that the registration books (they have no type of their own).
export const referenceDocumentsSchema = z
  .array(z.object({ fileId: id, title: optionalText(150) }))
  .max(MAX_NEW_DOCUMENTS, `Attach at most ${MAX_NEW_DOCUMENTS} reference documents at a time.`)
  .optional()
  .default([]);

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
  address: addressSchema, // the PRESENT address
  permanentAddress: addressSchema.optional().nullable(), // starts as a copy of the present one; null = not given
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
    ids: patientIdsSchema.optional().nullable(),
    documents: newDocumentsSchema,
    referenceDocuments: referenceDocumentsSchema,
    // Book the consultation (doctor, session, token or slot, payment) together with the registration, in the same transaction.
    // Required: a registration always books the first consultation, so the registration fee and the first visit are always recorded.
    // (null counts as missing; a key that is absent must fail too, which a refine on an optional key would not do)
    consultation: z.preprocess((v) => v ?? undefined, consultationSchema),
  })
  .refine(needsBirthInfo, BIRTH_MESSAGE);

// Quick registration from the Appointment screen: only the name and the mobile number are mandatory. Age, gender and category are
// optional (the rest of the record is completed later from the patient file); the consultation (token or slot) is booked with it.
export const quickRegisterSchema = z.object({
  fullName,
  mobileNo: mobile("mobile number"),
  ageYears: z.preprocess((v) => (v === "" || v === null ? undefined : v), ageYears.optional()).transform((v) => v ?? null),
  gender: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.enum(["MALE", "FEMALE", "OTHER"], { error: "Choose the gender." }).optional()).transform((v) => v ?? null),
  categoryId: z.preprocess((v) => (v === "" || v === null ? undefined : v), id.optional()).transform((v) => v ?? null),
  consultation: z.preprocess((v) => v ?? undefined, consultationSchema),
});

// Editing demographics, address and the primary emergency contact.
// removeEmergencyContact: the user asked to take the primary contact off the record (a blank contact alone leaves it unchanged).
export const updatePatientSchema = z
  .object({
    ...demographics,
    removeEmergencyContact: z.boolean().optional().default(false),
    ids: patientIdsSchema.optional().nullable(),
    clearIds: z.array(z.enum(ID_FIELDS)).optional().default([]), // identifiers to take off the record
    documents: newDocumentsSchema,
  })
  .refine(needsBirthInfo, BIRTH_MESSAGE);

// Which district's cities / towns the address boxes ask for (the names the form holds).
export const addressDistrictSchema = z.object({ state: z.string().trim().min(1).max(150), district: z.string().trim().min(1).max(150) });

// A pincode typed in the address box (the same rule as the address itself: 6 digits, not starting with 0).
export const addressPincodeSchema = z.object({ pincode: z.string().trim().regex(/^[1-9]\d{5}$/, "Enter a 6 digit pincode.") });

// A city / town typed in the address box (at least 2 characters).
export const addressCitySearchSchema = z.object({ q: z.string().trim().min(2).max(100) });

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
