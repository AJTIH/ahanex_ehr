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
export const createClinicMasterSchema = z.object({ code, name, flag: z.boolean() });

export const updateClinicMasterSchema = z.object({ code, name, flag: z.boolean(), isActive: z.boolean() });
