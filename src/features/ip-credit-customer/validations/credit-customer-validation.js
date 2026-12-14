import { z } from "zod";

const blank = (v) => v === undefined || v === null || String(v).trim() === "";
const optionalText = (max) => z.preprocess((v) => (blank(v) ? null : String(v).trim()), z.string().max(max, `Keep it within ${max} characters.`).nullable());

const name = z.string({ error: "Enter the customer name." }).trim().min(1, "Enter the customer name.").max(120, "Keep it within 120 characters.");
const customerType = z.enum(["INSURANCE", "CORPORATE"], { error: "Choose insurance or corporate." });
const phone = z.preprocess((v) => (blank(v) ? null : String(v).trim()), z.string().regex(/^[0-9+\-() ]{5,20}$/, "Enter a valid phone number.").nullable());

export const createCreditCustomerSchema = z.object({
  code: z.string({ error: "Enter the code." }).trim().min(1, "Enter the code.").max(10, "Keep it within 10 characters.").transform((v) => v.toUpperCase()),
  name,
  customerType,
  contactPerson: optionalText(80),
  phone,
  isActive: z.boolean().default(true),
});

// The code is fixed once the customer exists.
export const updateCreditCustomerSchema = z.object({ name, customerType, contactPerson: optionalText(80), phone, isActive: z.boolean().default(true) });
