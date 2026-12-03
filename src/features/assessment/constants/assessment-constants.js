export const paths = {
  queue: "/clinic/assessments",
  record: (visitId) => `/clinic/assessments/${visitId}`,
};

export const STATUS_LABELS = { NOT_STARTED: "Not started", IN_PROGRESS: "In progress", COMPLETED: "Completed" };

export const SEVERITY = [
  { value: "MILD", label: "Mild" },
  { value: "MODERATE", label: "Moderate" },
  { value: "SEVERE", label: "Severe" },
];
export const SEVERITY_LABELS = Object.fromEntries(SEVERITY.map((o) => [o.value, o.label]));

// The common reactions offered as radio choices (anything else is typed in the free text box next to them).
export const ALLERGY_REACTIONS = ["Rash", "Itching", "Swelling", "Breathlessness", "Vomiting", "Anaphylaxis"];

export const YES_NO_UNKNOWN = [
  { value: "UNKNOWN", label: "Unknown" },
  { value: "YES", label: "Yes" },
  { value: "NO", label: "No" },
];

export const YES_NO_UNKNOWN_LABELS = Object.fromEntries(YES_NO_UNKNOWN.map((o) => [o.value, o.label]));

export const CONSCIOUSNESS = [
  { value: "ALERT", label: "Alert", tone: "ok" },
  { value: "RESPONDS_TO_VOICE", label: "Responds to voice", tone: "warn" },
  { value: "RESPONDS_TO_PAIN", label: "Responds to pain", tone: "danger" },
  { value: "UNRESPONSIVE", label: "Unresponsive", tone: "danger" },
];
export const ORIENTATION = [
  { value: "ORIENTED", label: "Oriented", tone: "ok" },
  { value: "PARTIALLY_ORIENTED", label: "Partially oriented", tone: "warn" },
  { value: "DISORIENTED", label: "Disoriented", tone: "danger" },
];
export const MOBILITY = [
  { value: "INDEPENDENT", label: "Independent", tone: "ok" },
  { value: "WITH_AID", label: "Walks with aid", tone: "warn" },
  { value: "WHEELCHAIR", label: "Wheelchair", tone: "warn" },
  { value: "BEDRIDDEN", label: "Bedridden", tone: "danger" },
];
export const NUTRITION = [
  { value: "NORMAL", label: "Normal", tone: "ok" },
  { value: "UNDERWEIGHT", label: "Underweight", tone: "warn" },
  { value: "OVERWEIGHT", label: "Overweight", tone: "warn" },
  { value: "MALNOURISHED", label: "Malnourished", tone: "danger" },
];
export const PAIN_PRESENT = [
  { value: "NO", label: "No", tone: "ok" },
  { value: "YES", label: "Yes", tone: "danger" },
];
export const PAIN_TYPE = [
  { value: "ACUTE", label: "Acute", tone: "danger" },
  { value: "CHRONIC", label: "Chronic", tone: "warn" },
];
export const PAIN_CHARACTER = [
  { value: "SHARP", label: "Sharp", tone: "danger" },
  { value: "DULL", label: "Dull", tone: "neutral" },
  { value: "BURNING", label: "Burning", tone: "warn" },
  { value: "THROBBING", label: "Throbbing", tone: "danger" },
];
export const FALL_RISK = [
  { value: "LOW", label: "Low risk" },
  { value: "MODERATE", label: "Moderate risk" },
  { value: "HIGH", label: "High risk" },
];
export const FALL_RISK_LABELS = Object.fromEntries(FALL_RISK.map((o) => [o.value, o.label]));
export const PATIENT_CONDITION = [
  { value: "STABLE", label: "Stable", tone: "ok" },
  { value: "FAIR", label: "Fair", tone: "warn" },
  { value: "SERIOUS", label: "Serious", tone: "danger" },
  { value: "CRITICAL", label: "Critical", tone: "danger" },
];

// The ticked boxes of each section: [field, label].
export const HISTORY_CONDITIONS = [
  ["hxDiabetes", "Diabetes mellitus"],
  ["hxHypertension", "Hypertension"],
  ["hxCardiac", "Cardiac disease"],
  ["hxAsthma", "Asthma"],
  ["hxThyroid", "Thyroid disorder"],
];
export const CLINICAL_SIGNS = [
  ["gcPallor", "Pallor"],
  ["gcEdema", "Edema"],
  ["gcCyanosis", "Cyanosis"],
  ["gcJaundice", "Jaundice"],
  ["gcDehydration", "Dehydration"],
  ["gcRespDistress", "Respiratory distress"],
];
export const FALL_FACTORS = [
  ["fallHistory", "History of falls"],
  ["fallWalkingDifficulty", "Difficulty in walking"],
  ["fallDizziness", "Dizziness"],
  ["fallNeedsAssistance", "Mobility assistance required"],
];

// The vital signs: [field, label, unit]. BMI is calculated, never typed.
export const VITALS = [
  ["temperatureC", "Temperature", "°C"],
  ["pulse", "Pulse rate", "BPM"],
  ["respRate", "Respiratory rate", "/min"],
  ["bpSystolic", "Systolic BP", "mmHg"],
  ["bpDiastolic", "Diastolic BP", "mmHg"],
  ["spo2", "SpO₂", "%"],
  ["heightCm", "Height", "cm"],
  ["weightKg", "Weight", "kg"],
  ["rbsMgDl", "Random blood sugar", "mg/dL"],
  ["painScore", "Pain score", "0–10"],
];

// Alert thresholds for the vital signs: a value below `low` or above `high` is shown as abnormal. They are kept in this one place so they can
// be changed without touching the screen. Defaults only: the clinic's doctors should confirm them (doc/plan/open-questions.md).
// Children (under 12 years) have their own bands where the normal range differs; a band that is not listed uses the adult one.
export const CHILD_BELOW_YEARS = 12;
export const VITAL_THRESHOLDS = {
  temperatureC: { adult: { low: 35.5, high: 37.5 } },
  pulse: { adult: { low: 60, high: 100 }, child: { low: 70, high: 120 } },
  respRate: { adult: { low: 12, high: 20 }, child: { low: 18, high: 30 } },
  bpSystolic: { adult: { low: 90, high: 140 }, child: { low: 85, high: 120 } },
  bpDiastolic: { adult: { low: 60, high: 90 }, child: { low: 50, high: 80 } },
  spo2: { adult: { low: 95, high: null } },
  rbsMgDl: { adult: { low: 70, high: 140 } },
  painScore: { adult: { low: null, high: 6 } },
  bmi: { adult: { low: 18.5, high: 25 }, child: null }, // BMI of a child needs growth charts: not flagged
};

// The pregnancy section: radio choices.
export const PREG_APPLICABLE = [
  { value: "YES", label: "Yes", tone: "warn" },
  { value: "NO", label: "No", tone: "neutral" },
];
export const PREG_STATUS = [
  { value: "NOT_PREGNANT", label: "Not pregnant", tone: "ok" },
  { value: "PREGNANT", label: "Pregnant", tone: "danger" },
  { value: "POSSIBLY_PREGNANT", label: "Possibly pregnant", tone: "warn" },
  { value: "UNKNOWN", label: "Unknown", tone: "neutral" },
  { value: "NOT_APPLICABLE", label: "Not applicable", tone: "neutral" },
];
export const PREG_COMPLICATIONS = [
  { value: "NO", label: "No", tone: "ok" },
  { value: "YES", label: "Yes", tone: "danger" },
];
export const PREG_HIGH_RISK = [
  { value: "NO", label: "No", tone: "ok" },
  { value: "YES", label: "Yes", tone: "danger" },
  { value: "UNKNOWN", label: "Unknown", tone: "neutral" },
];
export const PREG_TEST = [
  { value: "POSITIVE", label: "Positive", tone: "danger" },
  { value: "NEGATIVE", label: "Negative", tone: "ok" },
  { value: "NOT_DONE", label: "Not done", tone: "neutral" },
];

// The sections of the assessment screen, in order: [anchor id, menu name]. The ids are on the cards of the form.
export const SECTIONS = [
  ["assess-complaints", "Chief complaints"],
  ["assess-vitals", "Vital signs"],
  ["assess-history", "Medical history"],
  ["assess-allergy", "Allergy assessment"],
  ["assess-general", "General clinical assessment"],
  ["assess-pregnancy", "Pregnancy assessment", "conditional"], // shown only when the pregnancy section is shown
  ["assess-pain", "Pain assessment"],
  ["assess-fall", "Fall risk assessment"],
  ["assess-notes", "Nursing notes"],
];

// The scale of the small range bar under a vital sign: [from, to] shown, with the normal range (VITAL_THRESHOLDS) shaded.
export const GAUGE_SCALE = {
  temperatureC: [34, 41],
  pulse: [40, 160],
  respRate: [8, 40],
  bpSystolic: [70, 200],
  bpDiastolic: [40, 120],
  spo2: [80, 100],
  rbsMgDl: [40, 300],
  bmi: [12, 40],
};

// The measures that can be drawn as a trend over the patient's visits: each has one or more lines.
export const TREND_METRICS = [
  { key: "bmi", label: "BMI", unit: "kg/m²", lines: [["bmi", "BMI"]], range: "bmi" },
  { key: "weightKg", label: "Weight", unit: "kg", lines: [["weightKg", "Weight"]] },
  { key: "bp", label: "Blood pressure", unit: "mmHg", lines: [["bpSystolic", "Systolic"], ["bpDiastolic", "Diastolic"]], range: "bpSystolic" },
  { key: "pulse", label: "Pulse", unit: "BPM", lines: [["pulse", "Pulse"]], range: "pulse" },
  { key: "temperatureC", label: "Temperature", unit: "°C", lines: [["temperatureC", "Temperature"]], range: "temperatureC" },
  { key: "spo2", label: "SpO₂", unit: "%", lines: [["spo2", "SpO₂"]], range: "spo2" },
  { key: "rbsMgDl", label: "Blood sugar", unit: "mg/dL", lines: [["rbsMgDl", "Blood sugar"]], range: "rbsMgDl" },
  { key: "respRate", label: "Respiratory rate", unit: "/min", lines: [["respRate", "Respiratory rate"]], range: "respRate" },
];

// The pain score faces, 0 (no pain) to 10 (worst pain).
export const PAIN_FACES = [
  { score: 0, emoji: "😀", label: "No pain" },
  { score: 1, emoji: "🙂", label: "Hardly any" },
  { score: 2, emoji: "🙂", label: "Mild" },
  { score: 3, emoji: "😐", label: "Mild" },
  { score: 4, emoji: "😐", label: "Moderate" },
  { score: 5, emoji: "😕", label: "Moderate" },
  { score: 6, emoji: "😟", label: "Moderate" },
  { score: 7, emoji: "😣", label: "Severe" },
  { score: 8, emoji: "😖", label: "Severe" },
  { score: 9, emoji: "😫", label: "Very severe" },
  { score: 10, emoji: "😭", label: "Worst pain" },
];
