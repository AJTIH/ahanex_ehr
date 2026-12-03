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

// A date typed or picked as YYYY-MM-DD: blank = none (null).
const dateField = (label) =>
  z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))), `Enter ${label} as a date.`);

const blank = (v) => v === undefined || v === null || String(v).trim() === "";
const flag = z.preprocess((v) => v === true || v === "true" || v === 1, z.boolean());
// A choice: blank = not chosen (null), anything else must be one of the options.
const choice = (values) => z.preprocess((v) => (blank(v) ? null : v), z.enum(values).nullable());
const answer = z.enum(["YES", "NO", "UNKNOWN"]).default("UNKNOWN");

const complaintLine = z.object({
  complaint: text(200),
  duration: text(50),
  onset: text(100),
  severity: choice(["MILD", "MODERATE", "SEVERE"]),
  location: text(150),
  associatedSymptoms: text(250),
  previousTreatment: text(250),
});

// What the nurse types. Saving a draft accepts anything well-formed; completing needs more (below).
export const assessmentSchema = z
  .object({
    complaints: z
      .array(z.any())
      .max(10, "At most 10 complaints.")
      // A row with nothing in it is ignored, not refused.
      .transform((rows) => rows.filter((r) => Object.values(r ?? {}).some((v) => !blank(v))))
      .pipe(z.array(complaintLine)),

    temperatureC: measure("the temperature", { min: 30, max: 45, decimals: 1 }),
    pulse: measure("the pulse rate", { min: 20, max: 300 }),
    respRate: measure("the respiratory rate", { min: 4, max: 80 }),
    bpSystolic: measure("the systolic pressure", { min: 40, max: 300 }),
    bpDiastolic: measure("the diastolic pressure", { min: 20, max: 200 }),
    spo2: measure("the oxygen saturation", { min: 50, max: 100 }),
    heightCm: measure("the height", { min: 20, max: 250, decimals: 1 }),
    weightKg: measure("the weight", { min: 0.5, max: 500, decimals: 1 }),
    rbsMgDl: measure("the blood sugar", { min: 10, max: 1000 }),
    painScore: measure("the pain score", { min: 0, max: 10 }),

    hxDiabetes: flag,
    hxHypertension: flag,
    hxCardiac: flag,
    hxAsthma: flag,
    hxThyroid: flag,
    hxOtherConditions: text(500),
    hxSurgeries: text(500),
    hxMedications: text(1000),
    hxFamily: text(500),
    hxHospitalization: text(500),

    allergyDrug: answer,
    allergyFood: answer,
    allergyOther: answer,
    allergyDrugDetails: text(500),
    allergyFoodDetails: text(500),
    allergyOtherDetails: text(500),
    allergyReaction: text(250),
    allergySeverity: choice(["MILD", "MODERATE", "SEVERE"]),
    allergyVerified: flag, // the nurse confirms the three answers with the patient or attendant

    gcAppearance: text(250),
    gcConsciousness: choice(["ALERT", "RESPONDS_TO_VOICE", "RESPONDS_TO_PAIN", "UNRESPONSIVE"]),
    gcOrientation: choice(["ORIENTED", "PARTIALLY_ORIENTED", "DISORIENTED"]),
    gcMobility: choice(["INDEPENDENT", "WITH_AID", "WHEELCHAIR", "BEDRIDDEN"]),
    gcNutrition: choice(["NORMAL", "UNDERWEIGHT", "OVERWEIGHT", "MALNOURISHED"]),
    gcPallor: flag,
    gcEdema: flag,
    gcCyanosis: flag,
    gcJaundice: flag,
    gcDehydration: flag,
    gcRespDistress: flag,

    painPresent: choice(["YES", "NO"]),
    painLocation: text(150),
    painDuration: text(100),
    painType: choice(["ACUTE", "CHRONIC"]),
    painCharacter: choice(["SHARP", "DULL", "BURNING", "THROBBING"]),

    fallHistory: flag,
    fallWalkingDifficulty: flag,
    fallDizziness: flag,
    fallNeedsAssistance: flag,
    fallRisk: choice(["LOW", "MODERATE", "HIGH"]),
    fallPrecautions: text(500),

    nursingObservations: text(2000),
    nursingInstructions: text(1000),
    patientCondition: choice(["STABLE", "FAIR", "SERIOUS", "CRITICAL"]),
    pregApplicable: choice(["YES", "NO"]),
    pregStatus: choice(["NOT_PREGNANT", "PREGNANT", "POSSIBLY_PREGNANT", "UNKNOWN", "NOT_APPLICABLE"]),
    pregLmp: dateField("the last menstrual period"),
    pregEdd: dateField("the expected date of delivery"),
    pregGravida: measure("the gravida", { min: 0, max: 30 }),
    pregPara: measure("the para", { min: 0, max: 30 }),
    pregLivingChildren: measure("the living children", { min: 0, max: 30 }),
    pregAbortions: measure("the abortions", { min: 0, max: 30 }),
    pregComplications: choice(["YES", "NO"]),
    pregComplicationsDetails: text(500),
    pregHighRisk: choice(["YES", "NO", "UNKNOWN"]),
    pregTest: choice(["POSITIVE", "NEGATIVE", "NOT_DONE"]),
    pregTestDate: dateField("the pregnancy test date"),
    pregRemarks: text(1000),
    needsAttention: flag,
    escalationRemarks: text(1000),
  })
  .superRefine((d, ctx) => {
    if (d.bpSystolic !== null && d.bpDiastolic !== null && d.bpDiastolic >= d.bpSystolic) {
      ctx.addIssue({ code: "custom", path: ["bpDiastolic"], message: "The diastolic pressure must be lower than the systolic." });
    }
    const today = new Date().toISOString().slice(0, 10);
    if (d.pregLmp !== null && d.pregLmp > today) ctx.addIssue({ code: "custom", path: ["pregLmp"], message: "The last menstrual period cannot be in the future." });
    if (d.pregLmp !== null && d.pregEdd !== null && d.pregEdd < d.pregLmp) ctx.addIssue({ code: "custom", path: ["pregEdd"], message: "The expected delivery date cannot be before the last menstrual period." });
    if (d.pregTestDate !== null && d.pregTestDate > today) ctx.addIssue({ code: "custom", path: ["pregTestDate"], message: "The test date cannot be in the future." });
    if (d.pregGravida !== null && d.pregPara !== null && d.pregAbortions !== null && d.pregPara + d.pregAbortions > d.pregGravida) {
      ctx.addIssue({ code: "custom", path: ["pregGravida"], message: "Gravida cannot be less than para plus abortions." });
    }
    d.complaints.forEach((c, index) => {
      if (c.complaint === null) ctx.addIssue({ code: "custom", path: ["complaints", index, "complaint"], message: "Enter the complaint." });
    });
  });

const VITAL_FIELDS = ["temperatureC", "pulse", "respRate", "bpSystolic", "bpDiastolic", "spo2", "heightCm", "weightKg", "rbsMgDl"];

// Completing says the nursing assessment is done: at least one complaint, at least one vital sign, and the allergy answers verified with the
// patient (an UNKNOWN answer may stay unknown, but it has been asked). A "yes" allergy needs the name of what the patient is allergic to.
export const completeAssessmentSchema = assessmentSchema.superRefine((d, ctx) => {
  if (d.complaints.length === 0) ctx.addIssue({ code: "custom", path: ["complaints"], message: "Enter at least one chief complaint." });
  if (VITAL_FIELDS.every((f) => d[f] === null)) ctx.addIssue({ code: "custom", path: ["temperatureC"], message: "Record at least one vital sign." });
  if (d.pregApplicable === "YES" && d.pregStatus === null) ctx.addIssue({ code: "custom", path: ["pregStatus"], message: "Choose the pregnancy status." });
  if (!d.allergyVerified) ctx.addIssue({ code: "custom", path: ["allergyVerified"], message: "Verify the allergy status with the patient before completing." });
  for (const [answer, details, field, what] of [
    [d.allergyDrug, d.allergyDrugDetails, "allergyDrugDetails", "medicine"],
    [d.allergyFood, d.allergyFoodDetails, "allergyFoodDetails", "food"],
    [d.allergyOther, d.allergyOtherDetails, "allergyOtherDetails", "substance"],
  ]) {
    if (answer === "YES" && details === null) ctx.addIssue({ code: "custom", path: [field], message: `Name the ${what} the patient is allergic to.` });
  }
});
