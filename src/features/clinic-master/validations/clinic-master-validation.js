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

// `amount` is the number of a master that has one (Frequencies: units per day): blank = none, otherwise above 0 and at most 99.99, two decimals at most.
const amount = z.preprocess(
  (v) => (v === "" || v === undefined || v === null ? null : typeof v === "string" ? Number(v.trim().replace(",", ".")) : v),
  z
    .number({ error: "Enter a number, for example 1.5." })
    .gt(0, "Enter a number above 0.")
    .max(99.99, "Keep it at 99.99 or less.")
    .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-9, "Use two decimal places at most.")
    .nullable(),
);

// `choice` is the value of a master with a one-of-many choice (Procedure groups: type); the service checks it against the master's options and ignores it elsewhere.
const choice = z.string().trim().max(30).optional();

export const createClinicMasterSchema = z.object({ code, name, flag: z.boolean(), choice, departmentId, specialityId, amount });

export const updateClinicMasterSchema = z.object({ code, name, flag: z.boolean(), choice, departmentId, specialityId, amount, isActive: z.boolean() });
