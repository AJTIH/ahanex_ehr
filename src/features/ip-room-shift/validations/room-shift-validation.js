import { z } from "zod";

const blank = (v) => v === undefined || v === null || String(v).trim() === "";
const id = (message) => z.preprocess((v) => (blank(v) ? undefined : v), z.coerce.number({ error: message }).int().positive(message));
const orNull = (schema) => z.preprocess((v) => (blank(v) ? null : v), schema.nullable());

// The date and time are the clinic's clock (Asia/Kolkata); both blank = now. The result carries `shiftedAt`, a Date or null.
export const shiftedAtOf = ({ shiftedDate, shiftedTime }) => {
  if (blank(shiftedDate) && blank(shiftedTime)) return null;
  const at = new Date(`${shiftedDate}T${shiftedTime}:00+05:30`);
  return Number.isNaN(at.getTime()) ? undefined : at;
};

export const shiftSchema = z
  .object({
    admissionId: id("Choose the patient."),
    bedId: id("Choose the bed to move to."),
    reason: z.string({ error: "Give the reason for the shift." }).trim().min(3, "Give the reason for the shift.").max(250, "Keep it within 250 characters."),
    shiftedDate: orNull(z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date.")),
    shiftedTime: orNull(z.string().trim().regex(/^\d{2}:\d{2}$/, "Enter the time.")),
  })
  .superRefine((d, ctx) => {
    if ((d.shiftedDate === null) !== (d.shiftedTime === null)) ctx.addIssue({ code: "custom", path: [d.shiftedDate === null ? "shiftedDate" : "shiftedTime"], message: "Enter both the date and the time, or leave both blank." });
    else if (shiftedAtOf(d) === undefined) ctx.addIssue({ code: "custom", path: ["shiftedDate"], message: "Enter a real date and time." });
  })
  .transform((d) => ({ admissionId: d.admissionId, bedId: d.bedId, reason: d.reason, shiftedAt: shiftedAtOf(d) }));
