// The sections of the clinical chart of an admission, in one place: the table, the right each needs, the fields (the screen and the server both read
// this list, so the form, the validation and the SQL cannot drift apart). `table`, the column names (field name in snake_case) and `derived` are fixed
// here and never come from a request.
//   type: text | textarea | integer | decimal | select | date | boolean        required: needs a value        requireOne: at least one of these fields
//   timed: the entry has a time of its own that the user may set (blank = now); otherwise it is recorded now
//   closable: the entry can be ended (a diet order, a care-plan item) with a note       doctor: the author must be a doctor (the logged-in user's)

const SHIFTS = [
  { value: "MORNING", label: "Morning" },
  { value: "EVENING", label: "Evening" },
  { value: "NIGHT", label: "Night" },
];

export const DIET_TYPES = [
  { value: "NORMAL", label: "Normal" },
  { value: "SOFT", label: "Soft" },
  { value: "LIQUID", label: "Liquid" },
  { value: "DIABETIC", label: "Diabetic" },
  { value: "LOW_SALT", label: "Low salt" },
  { value: "LOW_FAT", label: "Low fat" },
  { value: "RENAL", label: "Renal" },
  { value: "HIGH_PROTEIN", label: "High protein" },
  { value: "NIL_BY_MOUTH", label: "Nil by mouth" },
  { value: "TUBE_FEED", label: "Tube feed" },
  { value: "OTHER", label: "Other (say in the instructions)" },
];

export const IO_KINDS = [
  { value: "ORAL", label: "Oral", direction: "IN" },
  { value: "IV", label: "IV fluid", direction: "IN" },
  { value: "TUBE_FEED", label: "Tube feed", direction: "IN" },
  { value: "BLOOD", label: "Blood / products", direction: "IN" },
  { value: "URINE", label: "Urine", direction: "OUT" },
  { value: "DRAIN", label: "Drain", direction: "OUT" },
  { value: "VOMIT", label: "Vomit", direction: "OUT" },
  { value: "STOOL", label: "Stool", direction: "OUT" },
  { value: "OTHER", label: "Other", direction: null },
];

const WOUND_TYPES = [
  { value: "SURGICAL", label: "Surgical" },
  { value: "PRESSURE", label: "Pressure injury" },
  { value: "TRAUMATIC", label: "Traumatic" },
  { value: "DIABETIC", label: "Diabetic" },
  { value: "BURN", label: "Burn" },
  { value: "OTHER", label: "Other" },
];

const VITAL_FIELDS = [
  { name: "temperatureC", label: "Temp", unit: "°C", type: "decimal", min: 30, max: 45, decimals: 1 },
  { name: "pulse", label: "Pulse", unit: "/min", type: "integer", min: 20, max: 300 },
  { name: "respRate", label: "Resp", unit: "/min", type: "integer", min: 4, max: 80 },
  { name: "bpSystolic", label: "BP sys", unit: "mmHg", type: "integer", min: 40, max: 300 },
  { name: "bpDiastolic", label: "BP dia", unit: "mmHg", type: "integer", min: 20, max: 200 },
  { name: "spo2", label: "SpO₂", unit: "%", type: "integer", min: 50, max: 100 },
  { name: "rbsMgDl", label: "RBS", unit: "mg/dL", type: "integer", min: 10, max: 1000 },
  { name: "painScore", label: "Pain", unit: "0-10", type: "integer", min: 0, max: 10 },
  { name: "gcs", label: "GCS", unit: "3-15", type: "integer", min: 3, max: 15 },
];

export const CHART_SECTIONS = {
  vitals: {
    key: "vitals",
    title: "Vital signs",
    noun: "observation",
    table: "ip_vitals",
    right: "IP.NURSING.ADD",
    timed: true,
    requireOne: VITAL_FIELDS.map((f) => f.name),
    fields: [...VITAL_FIELDS, { name: "remarks", label: "Remarks", type: "text", maxLength: 250, wide: true }],
    list: [...VITAL_FIELDS.map((f) => f.name), "remarks"],
  },
  intakeOutput: {
    key: "intakeOutput",
    title: "Intake and output",
    noun: "entry",
    table: "ip_intake_output",
    right: "IP.NURSING.ADD",
    timed: true,
    fields: [
      { name: "direction", label: "Direction", type: "select", required: true, options: [{ value: "IN", label: "Intake (in)" }, { value: "OUT", label: "Output (out)" }] },
      { name: "kind", label: "What", type: "select", required: true, options: IO_KINDS.map(({ value, label }) => ({ value, label })) },
      { name: "amountMl", label: "Amount", unit: "ml", type: "integer", required: true, min: 1, max: 20000 },
      { name: "remarks", label: "Remarks", type: "text", maxLength: 250, wide: true },
    ],
    list: ["direction", "kind", "amountMl", "remarks"],
  },
  doctorRounds: {
    key: "doctorRounds",
    title: "Doctor rounds",
    noun: "round",
    table: "ip_doctor_rounds",
    right: "IP.ROUND.ADD",
    timed: true,
    doctor: true,
    fields: [
      { name: "findings", label: "Findings and progress", type: "textarea", required: true, maxLength: 2000, wide: true },
      { name: "plan", label: "Plan", type: "textarea", maxLength: 2000, wide: true },
    ],
    list: ["findings", "plan"],
  },
  nursingNotes: {
    key: "nursingNotes",
    title: "Nursing notes",
    noun: "note",
    table: "ip_nursing_notes",
    right: "IP.NURSING.ADD",
    timed: true,
    fields: [
      { name: "shift", label: "Shift", type: "select", required: true, options: SHIFTS },
      { name: "note", label: "Observation", type: "textarea", required: true, maxLength: 2000, wide: true },
    ],
    list: ["shift", "note"],
  },
  carePlan: {
    key: "carePlan",
    title: "Care plan",
    noun: "item",
    table: "ip_care_plan",
    right: "IP.NURSING.ADD",
    closable: { label: "Resolve", doneLabel: "Resolved" },
    fields: [
      { name: "problem", label: "Problem", type: "text", required: true, maxLength: 250, wide: true },
      { name: "goal", label: "Goal", type: "text", maxLength: 250, wide: true },
      { name: "intervention", label: "Nursing intervention", type: "textarea", required: true, maxLength: 500, wide: true },
    ],
    list: ["problem", "goal", "intervention"],
  },
  woundCare: {
    key: "woundCare",
    title: "Wound care",
    noun: "dressing",
    table: "ip_wound_care",
    right: "IP.NURSING.ADD",
    timed: true,
    fields: [
      { name: "site", label: "Site", type: "text", required: true, maxLength: 120 },
      { name: "woundType", label: "Wound type", type: "select", required: true, options: WOUND_TYPES },
      { name: "dressing", label: "Dressing done", type: "text", maxLength: 250, wide: true },
      { name: "observation", label: "Observation", type: "textarea", required: true, maxLength: 1000, wide: true },
      { name: "nextDueDate", label: "Next dressing due", type: "date" },
    ],
    list: ["site", "woundType", "observation", "nextDueDate"],
  },
  diet: {
    key: "diet",
    title: "Diet orders",
    noun: "order",
    table: "ip_diet_orders",
    right: "IP.DIET.ADD",
    closable: { label: "End", doneLabel: "Ended" },
    fields: [
      { name: "dietType", label: "Diet", type: "select", required: true, options: DIET_TYPES },
      { name: "startDate", label: "From", type: "date", required: true, defaultToday: true },
      { name: "instructions", label: "Instructions", type: "textarea", maxLength: 500, wide: true },
    ],
    list: ["dietType", "startDate", "instructions"],
  },
  fallRisk: {
    key: "fallRisk",
    title: "Fall risk",
    noun: "assessment",
    table: "ip_fall_risk",
    right: "IP.NURSING.ADD",
    timed: true,
    fields: [
      { name: "fallHistory", label: "History of falls", type: "boolean" },
      { name: "walkingDifficulty", label: "Difficulty walking", type: "boolean" },
      { name: "dizziness", label: "Dizziness", type: "boolean" },
      { name: "needsAssistance", label: "Needs help to move", type: "boolean" },
      { name: "precautions", label: "Precautions taken", type: "textarea", maxLength: 500, wide: true },
    ],
    // Worked out on the server from the four ticks: none = Low, one or two = Moderate, three or four = High.
    derived: [{ name: "riskLevel", label: "Risk" }],
    list: ["fallHistory", "walkingDifficulty", "dizziness", "needsAssistance", "riskLevel", "precautions"],
  },
  handover: {
    key: "handover",
    title: "Shift handover",
    noun: "handover",
    table: "ip_handovers",
    right: "IP.NURSING.ADD",
    timed: true,
    fields: [
      { name: "shift", label: "Handing-over shift", type: "select", required: true, options: SHIFTS },
      { name: "summary", label: "Summary of the shift", type: "textarea", required: true, maxLength: 1000, wide: true },
      { name: "pendingItems", label: "Pending for the next shift", type: "textarea", maxLength: 500, wide: true },
      { name: "handedTo", label: "Handed to", type: "text", maxLength: 120 },
    ],
    list: ["shift", "summary", "pendingItems", "handedTo"],
  },
};

export const SECTION_ORDER = ["vitals", "intakeOutput", "doctorRounds", "nursingNotes", "carePlan", "woundCare", "diet", "fallRisk", "handover"];

export const getSection = (key) => (Object.hasOwn(CHART_SECTIONS, key) ? CHART_SECTIONS[key] : null);

export const snake = (name) => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

// field name -> label, for the list of a section.
export const labelOf = (section, name) => section.fields.find((f) => f.name === name)?.label ?? section.derived?.find((d) => d.name === name)?.label ?? name;
export const fieldOf = (section, name) => section.fields.find((f) => f.name === name) ?? null;
