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
  provisionalDiagnosis: text(250, "Enter the provisional diagnosis."),
  admissionReason: text(500, "Give the reason for the admission."),
  attenderName: text(120, "Enter the attender's name."),
  attenderRelationshipId: optionalId,
  attenderMobile: z
    .string({ error: "Enter the attender's mobile number." })
    .trim()
    .refine((v) => /^\d{10}$/.test(v.replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, "")), "Enter a 10-digit mobile number.")
    .transform((v) => v.replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, "")),
  attenderAddress: optionalText(250),
  insuranceType: z.enum(INSURANCE_TYPES.map((x) => x.value), { error: "Choose how it is paid." }),
  expectedDischargeDate: optionalDate,
};

export const createAdmissionSchema = z.object({
  patientId: id("Find the patient first."),
  requestId: optionalId,
  bedId: optionalId, // a bed to give the patient at once (optional; needs the allocation right)
  admittedDate: z.string({ error: "Enter the admission date." }).trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the admission date."),
  admittedTime: z.string({ error: "Enter the admission time." }).trim().regex(/^\d{2}:\d{2}$/, "Enter the admission time."),
  admissionType: z.enum(ADMISSION_TYPES.map((x) => x.value), { error: "Choose the type of admission." }),
  admissionSource: z.enum(ADMISSION_SOURCES.map((x) => x.value), { error: "Choose where the patient came from." }),
  departmentId: id("Choose the admitting department."),
  admittingDoctorId: id("Choose the admitting doctor."),
  ...details,
});

export const updateAdmissionSchema = z.object(details);

export const documentSchema = z.object({
  kind: z.enum(DOCUMENT_KINDS.map((x) => x.value), { error: "Choose the document." }),
  received: z.boolean(),
  remarks: optionalText(250),
});

export const reasonSchema = z.object({ reason: z.string({ error: "Give a reason." }).trim().min(3, "Give a reason.").max(250, "Keep it within 250 characters.") });
