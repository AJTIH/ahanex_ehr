import { z } from "zod";
import { cleanName, isValidMobile, normalizeMobile } from "@/features/patient/rules/patient-normalize";

const optionalText = (max) => z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));

export const createDoctorSchema = z.object({
  fullName: z.string().trim().min(2, "Enter the doctor's name.").max(120).transform(cleanName),
  qualification: optionalText(150),
  speciality: optionalText(100),
  registrationNo: z.string().trim().toUpperCase().max(40).optional().nullable().transform((v) => (v ? v : null)),
  mobileNo: z
    .string()
    .trim()
    .optional()
    .nullable()
    .refine((v) => !v || isValidMobile(v), "Enter a 10 digit mobile number.")
    .transform((v) => (v ? normalizeMobile(v) : null)),
  userId: z.coerce.number().int().positive().optional().nullable().transform((v) => v ?? null),
});

export const updateDoctorSchema = createDoctorSchema.extend({ isActive: z.boolean() });
