export const paths = {
  queue: "/clinic/consultations",
  record: (visitId) => `/clinic/consultations/${visitId}`,
};

// How many earlier consultations of the patient the record page shows next to the form.
export const HISTORY_LIMIT = 8;

export const STATUS_LABELS = { WAITING: "Waiting", IN_PROGRESS: "In progress", COMPLETED: "Completed" };

// When a requested procedure is to be done. Stored as the code; the label is what the screens show. `needsSessions`: the doctor also says for how
// many days or sessions.
export const PROCEDURE_SCHEDULES = [
  { value: "ONCE", label: "Once", needsSessions: false },
  { value: "DAILY", label: "Daily", needsSessions: true },
  { value: "TWICE_DAILY", label: "Twice a day", needsSessions: true },
  { value: "THRICE_DAILY", label: "Three times a day", needsSessions: true },
  { value: "ALTERNATE", label: "Alternate days", needsSessions: true },
  { value: "WEEKLY", label: "Weekly", needsSessions: true },
  { value: "AFTER_MEDICATION", label: "After the medication", needsSessions: false },
  { value: "BEFORE_MEDICATION", label: "Before the medication", needsSessions: false },
  { value: "AFTER_COURSE", label: "After the course of treatment", needsSessions: false },
  { value: "SOS", label: "Only if needed (SOS)", needsSessions: false },
  { value: "NEXT_VISIT", label: "At the next visit", needsSessions: false },
];
export const PROCEDURE_SCHEDULE_LABELS = Object.fromEntries(PROCEDURE_SCHEDULES.map((s) => [s.value, s.label]));
export const MAX_PROCEDURE_LINES = 30;

// Procedure requests of the last PENDING_REQUEST_DAYS days (by visit date) that are not billed yet show on the procedure billing desk.
export const PENDING_REQUEST_DAYS = 30;

// When an investigation is to be done (the labels of PROCEDURE_SCHEDULES apply to the shared codes). `needsSessions`: for how many days or times.
export const INVESTIGATION_SCHEDULES = [
  { value: "ONCE", label: "Once", needsSessions: false },
  { value: "URGENT", label: "Urgent (today)", needsSessions: false },
  { value: "FASTING", label: "Fasting sample", needsSessions: false },
  { value: "DAILY", label: "Daily", needsSessions: true },
  { value: "ALTERNATE", label: "Alternate days", needsSessions: true },
  { value: "WEEKLY", label: "Weekly", needsSessions: true },
  { value: "AFTER_MEDICATION", label: "After the medication", needsSessions: false },
  { value: "BEFORE_MEDICATION", label: "Before the medication", needsSessions: false },
  { value: "AFTER_COURSE", label: "After the course of treatment", needsSessions: false },
  { value: "SOS", label: "Only if needed (SOS)", needsSessions: false },
  { value: "NEXT_VISIT", label: "At the next visit", needsSessions: false },
];
// Every schedule code of either list, to show a stored value.
export const REQUEST_SCHEDULE_LABELS = { ...Object.fromEntries(INVESTIGATION_SCHEDULES.map((s) => [s.value, s.label])), ...PROCEDURE_SCHEDULE_LABELS };
export const REQUEST_KINDS = { PROCEDURE: { schedules: PROCEDURE_SCHEDULES, noun: "procedure" }, INVESTIGATION: { schedules: INVESTIGATION_SCHEDULES, noun: "investigation" } };

// ---- IP admission request (the doctor advises an admission from the consultation) ----
export const ADMISSION_TYPES = [
  { value: "ELECTIVE", label: "Elective (planned)" },
  { value: "EMERGENCY", label: "Emergency" },
  { value: "DAY_CARE", label: "Day care" },
  { value: "MATERNITY", label: "Maternity" },
];
export const ADMISSION_PRIORITIES = [
  { value: "ROUTINE", label: "Routine" },
  { value: "URGENT", label: "Urgent" },
];
export const BED_CATEGORIES = [
  { value: "GENERAL", label: "General ward" },
  { value: "SEMI_PRIVATE", label: "Semi-private" },
  { value: "PRIVATE", label: "Private room" },
  { value: "DELUXE", label: "Deluxe room" },
  { value: "ICU", label: "ICU" },
  { value: "MICU", label: "MICU" },
  { value: "SICU", label: "SICU" },
  { value: "NICU", label: "NICU" },
  { value: "PICU", label: "PICU" },
  { value: "LABOUR", label: "Labour room" },
  { value: "ISOLATION", label: "Isolation room" },
  { value: "DAY_CARE", label: "Day care" },
];
export const INSURANCE_TYPES = [
  { value: "CASH", label: "Cash" },
  { value: "INSURANCE", label: "Insurance" },
  { value: "CORPORATE", label: "Corporate" },
  { value: "GOVERNMENT", label: "Government scheme" },
];
const labelsOf = (list) => Object.fromEntries(list.map((x) => [x.value, x.label]));
export const ADMISSION_LABELS = {
  type: labelsOf(ADMISSION_TYPES),
  priority: labelsOf(ADMISSION_PRIORITIES),
  bed: labelsOf(BED_CATEGORIES),
  insurance: labelsOf(INSURANCE_TYPES),
};
