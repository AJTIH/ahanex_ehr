import { INSURANCE_TYPES } from "@/features/consultation/constants/consultation-constants";

// The kinds of admission (functional design 3.B) and where the patient came from (3.A).
export const ADMISSION_TYPES = [
  { value: "EMERGENCY", label: "Emergency" },
  { value: "ELECTIVE", label: "Elective" },
  { value: "DIRECT", label: "Direct admission" },
  { value: "TRANSFER", label: "Transfer" },
  { value: "DAY_CARE", label: "Day care" },
  { value: "MATERNITY", label: "Maternity" },
];
export const ADMISSION_SOURCES = [
  { value: "OP", label: "OP" },
  { value: "EMERGENCY", label: "Emergency" },
  { value: "DIRECT", label: "Direct admission" },
  { value: "TRANSFER", label: "Transfer" },
];
export { INSURANCE_TYPES };
// Why the patient is admitted. The label is what is stored in the admission's reason.
export const ADMISSION_REASONS = ["Delivery", "Surgical management", "Medical management", "Casualty", "Observation", "Other"].map((x) => ({ value: x, label: x }));

// The documents of an admission (functional design 3.C). The checklist records that each one was received; the files themselves are not stored here.
export const DOCUMENT_KINDS = [
  { value: "CONSENT", label: "Admission consent" },
  { value: "PATIENT_ID", label: "Patient identification" },
  { value: "INSURANCE", label: "Insurance documents" },
  { value: "INITIAL_ASSESSMENT", label: "Initial clinical assessment" },
  { value: "DOCTOR_NOTES", label: "Doctor admission notes" },
  { value: "DECLARATION", label: "Patient and bystander declaration" },
];

const labelsOf = (list) => Object.fromEntries(list.map((x) => [x.value, x.label]));
export const LABELS = {
  type: labelsOf(ADMISSION_TYPES),
  source: labelsOf(ADMISSION_SOURCES),
  insurance: labelsOf(INSURANCE_TYPES),
  document: labelsOf(DOCUMENT_KINDS),
};

export const STATUS_LABELS = { ADMITTED: "Admitted", DISCHARGED: "Discharged", CANCELLED: "Cancelled" };

export const paths = {
  home: "/ip",
  requests: "/ip/requests",
  admissions: "/ip/admissions",
  newAdmission: (requestId) => (requestId ? `/ip/admissions/new?request=${requestId}` : "/ip/admissions/new"),
  admission: (id) => `/ip/admissions/${id}`,
  edit: (id) => `/ip/admissions/${id}/edit`,
  print: (id) => `/ip/admissions/${id}/print`,
  chart: (id) => `/ip/admissions/${id}/chart`,
};
