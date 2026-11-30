import { z } from "zod";
import { normalizeAmount } from "../../consultation-fee/rules/fee-rules.js";

// Typed by the user: short, upper case, letters and digits only.
const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{2,10}$/, "Enter 2 to 10 letters or digits, without spaces.");

const name = z.string().trim().min(1, "Enter a name.").max(150);
const id = (message) => z.coerce.number({ error: message }).int(message).positive(message);

// An amount is text with up to 2 decimals (never a float); the form sends it as typed.
const amount = (message) =>
  z
    .string({ error: message })
    .trim()
    .refine((v) => normalizeAmount(v) !== null, message)
    .transform((v) => normalizeAmount(v));

export const createCategorySchema = z.object({ code, name, groupId: id("Choose the group.") });
export const updateCategorySchema = createCategorySchema.extend({ isActive: z.boolean() });

const paise = (v) => {
  const [r, p = "0"] = String(v).split(".");
  return Number(r) * 100 + Number(p.padEnd(2, "0"));
};

const procedureShape = {
  code,
  name,
  groupId: id("Choose the group."),
  categoryId: id("Choose the category."),
  rate: amount("Enter the rate, for example 250 or 250.50."),
  minAmount: amount("Enter the lowest amount, for example 200."),
  maxAmount: amount("Enter the highest amount, for example 300."),
};

// min <= rate <= max. The group is not trusted by itself: the server takes it from the chosen category.
function checkRange(d, ctx) {
  if (paise(d.minAmount) > paise(d.rate)) ctx.addIssue({ code: "custom", path: ["minAmount"], message: "The lowest amount cannot be above the rate." });
  if (paise(d.rate) > paise(d.maxAmount)) ctx.addIssue({ code: "custom", path: ["maxAmount"], message: "The rate cannot be above the highest amount." });
}

export const createProcedureSchema = z.object(procedureShape).superRefine(checkRange);
export const updateProcedureSchema = z.object({ ...procedureShape, isActive: z.boolean() }).superRefine(checkRange);
