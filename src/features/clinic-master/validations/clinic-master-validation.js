import { z } from "zod";

// Typed by the user: short, upper case, letters and digits only.
const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{2,10}$/, "Enter 2 to 10 letters or digits, without spaces.");

const name = z.string().trim().min(1, "Enter a name.").max(150);

// `flag` is the master's one yes/no switch (ask for the institution / validity dates required). A master without a
// switch still sends false, and the service ignores it.
// `departmentId` is the department link of a master that has one (Specialities); the service requires it there and ignores it elsewhere.
const departmentId = z.preprocess((v) => (v === "" || v === null ? undefined : v), z.coerce.number().int().positive().optional()).transform((v) => v ?? null);

// `specialityId` is the same for the speciality link of a master that has one (Specializations).
const specialityId = z.preprocess((v) => (v === "" || v === null ? undefined : v), z.coerce.number().int().positive().optional()).transform((v) => v ?? null);

export const createClinicMasterSchema = z.object({ code, name, flag: z.boolean(), departmentId, specialityId });

export const updateClinicMasterSchema = z.object({ code, name, flag: z.boolean(), departmentId, specialityId, isActive: z.boolean() });
