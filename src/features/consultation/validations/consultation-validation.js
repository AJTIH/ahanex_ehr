import { z } from "zod";
import { ADMISSION_PRIORITIES, ADMISSION_TYPES, INSURANCE_TYPES, INVESTIGATION_SCHEDULES, MAX_PROCEDURE_LINES, PROCEDURE_SCHEDULES } from "../constants/consultation-constants";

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
    frequency: text(250),
    duration: text(250),
    quantity: measure("the quantity", { min: 1, max: 100000 }),
    instructions: text(250),
  })
  // The server fills the name of a medicine picked from the item master; a typed one needs its name.
  .refine((l) => l.itemId !== null || l.medicineName !== null, { message: "Choose the medicine or type its name.", path: ["medicineName"] });

const requestLine = (noun, schedules) =>
  z.object({
    procedureId: z.preprocess((v) => (blank(v) ? undefined : v), z.coerce.number({ error: `Choose the ${noun}.` }).int().positive(`Choose the ${noun}.`)),
    schedule: z.enum(schedules.map((x) => x.value), { error: "Choose when it is to be done." }),
    sessions: measure("the number of days or sessions", { min: 1, max: 365 }),
    instructions: text(250),
  });
const procedureLine = requestLine("procedure", PROCEDURE_SCHEDULES);
const investigationLine = requestLine("investigation", INVESTIGATION_SCHEDULES);

// The IP admission request: absent (null) unless the doctor advises an admission. The reason and the diagnosis are asked for when completing.
const admissionRequest = z
  .object({
    admissionType: z.enum(ADMISSION_TYPES.map((x) => x.value), { error: "Choose the type of admission." }),
    priority: z.enum(ADMISSION_PRIORITIES.map((x) => x.value), { error: "Choose the priority." }),
    departmentId: z.preprocess((v) => (blank(v) ? null : v), z.coerce.number().int().positive().nullable()),
    bedCategory: z.string({ error: "Choose the room type." }).trim().min(1, "Choose the room type.").max(20, "Choose the room type.").transform((v) => v.toUpperCase()),
    provisionalDiagnosis: text(250),
    reason: text(500),
    expectedStayDays: measure("the expected stay in days", { min: 1, max: 365 }),
    insuranceType: z.enum(INSURANCE_TYPES.map((x) => x.value), { error: "Choose how it is paid." }),
    remarks: text(500),
  })
  .nullable()
  .optional()
  .default(null);

// A list of requests (procedures or investigations): empty rows are ignored; the same one cannot be asked twice with the same schedule.
const requestList = (line, noun) =>
  z
    .array(z.any())
    .max(MAX_PROCEDURE_LINES, `At most ${MAX_PROCEDURE_LINES} ${noun} requests.`)
    .optional()
    .default([])
    .transform((rows) => rows.filter((r) => !blank(r?.procedureId)))
    .pipe(z.array(line))
    .refine((rows) => new Set(rows.map((r) => `${r.procedureId}:${r.schedule}`)).size === rows.length, `The same ${noun} is requested twice with the same schedule.`);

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
    procedures: requestList(procedureLine, "procedure"),
    investigations: requestList(investigationLine, "investigation"),
    admission: admissionRequest,
  })
  .superRefine((d, ctx) => {
    if (d.bpSystolic !== null && d.bpDiastolic !== null && d.bpDiastolic >= d.bpSystolic) {
      ctx.addIssue({ code: "custom", path: ["bpDiastolic"], message: "The diastolic pressure must be lower than the systolic." });
    }
  });

// Completing locks the record, so it needs the minimum a consultation must say: why the patient came and what the doctor found.
export const completeConsultationSchema = consultationSchema.superRefine((d, ctx) => {
  if (!d.chiefComplaint) ctx.addIssue({ code: "custom", path: ["chiefComplaint"], message: "Enter the chief complaint." });
  if (d.admission && !d.admission.reason) ctx.addIssue({ code: "custom", path: ["admission", "reason"], message: "Give the reason for the admission." });
  if (d.admission && !d.admission.provisionalDiagnosis) ctx.addIssue({ code: "custom", path: ["admission", "provisionalDiagnosis"], message: "Enter the provisional diagnosis." });
  if (d.diagnoses.length === 0) ctx.addIssue({ code: "custom", path: ["diagnoses"], message: "Enter at least one diagnosis." });
});

export const addendumSchema = z.object({
  note: z.string({ error: "Write the addendum." }).trim().min(3, "Write the addendum.").max(2000, "Keep it within 2000 characters."),
});
