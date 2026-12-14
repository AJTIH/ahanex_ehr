import { z } from "zod";
import { DISCHARGE_TYPES } from "../constants/discharge-entry-constants.js";

const blank = (v) => v === undefined || v === null || String(v).trim() === "";
const optionalText = (max) =>
  z
    .string()
    .trim()
    .max(max, `Keep it within ${max} characters.`)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));
const reason = z.string({ error: "Give a reason." }).trim().min(3, "Give a reason.").max(250, "Keep it within 250 characters.");
const id = (message) => z.preprocess((v) => (blank(v) ? undefined : v), z.coerce.number({ error: message }).int().positive(message));

// The date and time are typed on the clinic's clock (Asia/Kolkata, UTC+05:30) as "YYYY-MM-DDTHH:mm".
export const CLINIC_OFFSET_MIN = 330;
export const dischargedAtSchema = z
  .string({ error: "Enter the discharge date and time." })
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Enter the discharge date and time.")
  .transform((v, ctx) => {
    const [d, t] = v.split("T");
    const [y, mo, da] = d.split("-").map(Number);
    const [h, mi] = t.split(":").map(Number);
    const local = new Date(Date.UTC(y, mo - 1, da, h, mi));
    if (h > 23 || mi > 59 || local.getUTCFullYear() !== y || local.getUTCMonth() !== mo - 1 || local.getUTCDate() !== da) {
      ctx.addIssue({ code: "custom", message: "Enter a real date and time." });
      return z.NEVER;
    }
    const date = new Date(local.getTime() - CLINIC_OFFSET_MIN * 60_000);
    return date;
  });

export const enterSchema = z.object({
  type: z.enum(DISCHARGE_TYPES.map((t) => t.value), { error: "Choose the discharge reason." }),
  typeNote: optionalText(250),
  dischargedAt: dischargedAtSchema,
});
export const cancelOneSchema = z.object({ kind: z.enum(["SERVICE", "INVESTIGATION", "MEDICINE"], { error: "Choose what to cancel." }), id: id("Choose what to cancel."), reason });
export const cancelAllSchema = z.object({ reason });
export const reverseSchema = z.object({ reason });
