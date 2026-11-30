import { z } from "zod";

// A number typed in a box: blank = not measured (null), anything else must be a number inside the range. Never coerced from "" to 0.
const measure = (label, { min, max, decimals = 0 }) =>
  z.preprocess(
    (v) => (v === "" || v === undefined || v === null ? null : typeof v === "string" ? Number(v.trim()) : v),
    z
      .number({ error: `Enter ${label} as a number.` })
      .min(min, `${label} must be at least ${min}.`)
      .max(max, `${label} cannot be above ${max}.`)
      .refine((v) => decimals > 0 || Number.isInteger(v), `${label} must be a whole number.`)
      .refine((v) => Math.abs(v * 10 ** decimals - Math.round(v * 10 ** decimals)) < 1e-9, `${label} can have ${decimals} decimal place${decimals === 1 ? "" : "s"} at most.`)
      .nullable(),
  );

const text = (max) =>
  z
    .string()
    .trim()
    .max(max, `Keep it within ${max} characters.`)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

const blank = (v) => v === undefined || v === null || String(v).trim() === "";

const prescriptionLine = z
  .object({
    itemId: z.preprocess((v) => (blank(v) ? null : v), z.coerce.number().int().positive().nullable()),
    medicineName: text(150),
    dose: text(50),
    frequency: text(50),
    duration: text(50),
    quantity: measure("the quantity", { min: 1, max: 100000 }),
    instructions: text(250),
  })
  // The server fills the name of a medicine picked from the item master; a typed one needs its name.
  .refine((l) => l.itemId !== null || l.medicineName !== null, { message: "Choose the medicine or type its name.", path: ["medicineName"] });

// What the doctor types while seeing the patient. Saving a draft accepts anything that is well-formed; completing needs more (below).
export const consultationSchema = z
  .object({
    chiefComplaint: text(1000),
    clinicalNotes: text(4000),
    advice: text(1000),
    followUpDate: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((v) => (v ? v : null))
      .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Enter the follow-up date."),
    bpSystolic: measure("the systolic pressure", { min: 40, max: 300 }),
    bpDiastolic: measure("the diastolic pressure", { min: 20, max: 200 }),
    pulse: measure("the pulse", { min: 20, max: 300 }),
    temperatureC: measure("the temperature", { min: 30, max: 45, decimals: 1 }),
    spo2: measure("the oxygen saturation", { min: 50, max: 100 }),
    weightKg: measure("the weight", { min: 0.5, max: 500, decimals: 1 }),
    heightCm: measure("the height", { min: 20, max: 250, decimals: 1 }),
    diagnoses: z
      .array(z.string().trim().max(250, "Keep each diagnosis within 250 characters."))
      .max(10, "At most 10 diagnoses.")
      .transform((list) => list.filter((d) => d.length > 0)),
    prescriptions: z
      .array(z.any())
      .max(30, "At most 30 prescription lines.")
      // A row with nothing in it is ignored, not refused.
      .transform((rows) => rows.filter((r) => !blank(r?.itemId) || !blank(r?.medicineName) || !blank(r?.dose) || !blank(r?.frequency) || !blank(r?.duration) || !blank(r?.quantity) || !blank(r?.instructions)))
      .pipe(z.array(prescriptionLine)),
  })
  .superRefine((d, ctx) => {
    if (d.bpSystolic !== null && d.bpDiastolic !== null && d.bpDiastolic >= d.bpSystolic) {
      ctx.addIssue({ code: "custom", path: ["bpDiastolic"], message: "The diastolic pressure must be lower than the systolic." });
    }
  });

// Completing locks the record, so it needs the minimum a consultation must say: why the patient came and what the doctor found.
export const completeConsultationSchema = consultationSchema.superRefine((d, ctx) => {
  if (!d.chiefComplaint) ctx.addIssue({ code: "custom", path: ["chiefComplaint"], message: "Enter the chief complaint." });
  if (d.diagnoses.length === 0) ctx.addIssue({ code: "custom", path: ["diagnoses"], message: "Enter at least one diagnosis." });
});

export const addendumSchema = z.object({
  note: z.string({ error: "Write the addendum." }).trim().min(3, "Write the addendum.").max(2000, "Keep it within 2000 characters."),
});
