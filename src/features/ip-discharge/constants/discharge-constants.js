export const DISCHARGE_TYPES = [
  { value: "NORMAL", label: "Normal discharge" },
  { value: "DOR", label: "Discharge on request (DOR)" },
  { value: "LAMA", label: "Left against medical advice (LAMA)" },
  { value: "DOMA", label: "Discharge on medical advice" },
  { value: "TRANSFER", label: "Transfer to another hospital" },
  { value: "DEATH", label: "Death / expired" },
  { value: "ABSCONDED", label: "Absconded" },
  { value: "DAYCARE", label: "Day care discharge" },
];
// The clearances (design 11.D). `required` ones must be given before the discharge is completed; insurance only when the admission is not a cash one.
export const CLEARANCES = [
  { kind: "NURSING", label: "Nursing clearance", help: "Lines, drains and handover finished; the nurse is satisfied the patient can leave.", required: true },
  { kind: "PHARMACY", label: "Pharmacy clearance", help: "Unused medicine returned and the medicine charge settled with the pharmacy.", required: true },
  { kind: "BILLING", label: "Billing clearance", help: "The final bill is made and nothing is owed, or the open amount is explained.", required: true },
  { kind: "INSURANCE", label: "Insurance clearance", help: "The insurer's authorization and claim papers are in order (insured and corporate patients).", required: false },
  { kind: "BELONGINGS", label: "Belongings clearance", help: "The patient's belongings were handed back, if any were kept.", required: false },
];
export const CLEARANCE_LABELS = Object.fromEntries(CLEARANCES.map((c) => [c.kind, c.label]));
export const STATUS_LABELS = { INITIATED: "Summary being prepared", APPROVED: "Approved by the doctor", COMPLETED: "Discharged", CANCELLED: "Cancelled" };
export const LABELS = { type: Object.fromEntries(DISCHARGE_TYPES.map((t) => [t.value, t.label])), status: STATUS_LABELS };
// The summary sections the doctor writes (the rest of the summary is taken from the record).
export const SUMMARY_FIELDS = [
  { name: "finalDiagnosis", label: "Final diagnosis", rows: 2, max: 500, required: true },
  { name: "presentingComplaints", label: "Presenting complaints", rows: 3, max: 2000 },
  { name: "medicalHistory", label: "Relevant medical history", rows: 3, max: 2000 },
  { name: "clinicalFindings", label: "Clinical findings", rows: 3, max: 2000 },
  { name: "treatmentProvided", label: "Treatment provided", rows: 3, max: 2000 },
  { name: "proceduresPerformed", label: "Procedures performed", rows: 2, max: 2000 },
  { name: "hospitalCourse", label: "Hospital course", rows: 5, max: 4000, required: true },
  { name: "conditionAtDischarge", label: "Condition at discharge", rows: 1, max: 250, required: true },
  { name: "dischargeMedications", label: "Discharge medications", rows: 4, max: 2000 },
  { name: "followUp", label: "Follow-up instructions", rows: 3, max: 2000, required: true },
  { name: "dietaryAdvice", label: "Dietary advice", rows: 2, max: 2000 },
  { name: "warningSigns", label: "Warning signs and emergency instructions", rows: 3, max: 2000 },
];
export const paths = { home: "/ip/discharges", admission: (id) => `/ip/admissions/${id}/discharge`, print: (id) => `/ip/admissions/${id}/discharge/print` };
