import { z } from "zod";
import { ADMISSION_SOURCES, ADMISSION_TYPES, DOCUMENT_KINDS, INSURANCE_TYPES } from "../constants/ip-admission-constants.js";

const blank = (v) => v === undefined || v === null || String(v).trim() === "";
const id = (message) => z.preprocess((v) => (blank(v) ? undefined : v), z.coerce.number({ error: message }).int().positive(message));
const optionalId = z.preprocess((v) => (blank(v) ? null : v), z.coerce.number().int().positive().nullable());
const text = (max, message) => z.string({ error: message }).trim().min(1, message).max(max, `Keep it within ${max} characters.`);
const optionalText = (max) =>
  z
    .string()
    .trim()
    .max(max, `Keep it within ${max} characters.`)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));
const optionalDate = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Enter the date.");

// What can change after the admission is made.
const details = {
  consultantDoctorId: id("Choose the consultant doctor."),
  referringDoctorName: optionalText(150),
  // The diagnosis is no longer asked at admission; the column is NOT NULL, so it is stored as an empty string.
  provisionalDiagnosis: z.string().trim().max(250, "Keep it within 250 characters.").optional().nullable().transform((v) => v ?? ""),
  admissionReason: text(500, "Choose the reason for the admission."),
  // The bystander is optional; the columns are NOT NULL, so "not given" is stored as an empty string.
  bystanderName: z.string().trim().max(120, "Keep it within 120 characters.").optional().nullable().transform((v) => v ?? ""),
  bystanderRelationshipId: optionalId,
  bystanderMobile: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v ?? "").replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, ""))
    .refine((v) => v === "" || /^\d{10}$/.test(v), "Enter a 10-digit mobile number."),
  bystanderAddress: optionalText(250),
  insuranceType: z.enum(INSURANCE_TYPES.map((x) => x.value), { error: "Choose how it is paid." }),
  expectedDischargeDate: optionalDate,
};

export const createAdmissionSchema = z.object({
  patientId: id("Find the patient first."),
  requestId: optionalId,
  bedId: id("Choose a bed."), // the bed is mandatory; the bed service checks it is free and the user may allocate
  admittedDate: z.string({ error: "Enter the admission date." }).trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the admission date."),
  admittedTime: z.string({ error: "Enter the admission time." }).trim().regex(/^\d{2}:\d{2}$/, "Enter the admission time."),
  admissionType: z.enum(ADMISSION_TYPES.map((x) => x.value), { error: "Choose the type of admission." }),
  admissionSource: z.enum(ADMISSION_SOURCES.map((x) => x.value), { error: "Choose where the patient came from." }),
  departmentId: id("Choose the admitting department."),
  admittingDoctorId: id("Choose the admitting doctor."),
  ...details,
  consultantDoctorId: optionalId, // not asked on a new admission: the admitting doctor is the consultant
}).transform((d) => ({ ...d, consultantDoctorId: d.consultantDoctorId ?? d.admittingDoctorId }));

export const updateAdmissionSchema = z.object(details);

export const documentSchema = z.object({
  kind: z.enum(DOCUMENT_KINDS.map((x) => x.value), { error: "Choose the document." }),
  received: z.boolean(),
  remarks: optionalText(250),
});

export const reasonSchema = z.object({ reason: z.string({ error: "Give a reason." }).trim().min(3, "Give a reason.").max(250, "Keep it within 250 characters.") });
