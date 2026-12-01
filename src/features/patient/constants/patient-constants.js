// Numbering for the clinic. One owner: sequenceService (document_sequences, CLAUDE.md rule 11); never MAX()+1.
// Document types are plain strings in document_sequences, so nothing to migrate. Only PATIENT_UHID is issued today;
// the others are reserved so a later module cannot reuse the name for something else.
export const CLINIC_DOCUMENT_TYPES = {
  PATIENT_UHID: "PATIENT_UHID",
  OP_VISIT: "OP_VISIT",
  INVOICE: "INVOICE",
  PAYMENT: "PAYMENT",
};

// The "other ID" a patient may give besides Aadhaar and ABHA (patients.other_id_type, migration 0104).
export const OTHER_ID_TYPES = [
  { value: "PASSPORT", label: "Passport" },
  { value: "VOTER_ID", label: "Voter ID" },
  { value: "DRIVING_LICENCE", label: "Driving licence" },
  { value: "PAN", label: "PAN" },
];
export const OTHER_ID_LABELS = Object.fromEntries(OTHER_ID_TYPES.map((t) => [t.value, t.label]));

// What a patient document is (patient_documents.doc_type, migration 0104).
export const PATIENT_DOCUMENT_TYPES = [
  { value: "ID_PROOF", label: "ID proof" },
  { value: "ADDRESS_PROOF", label: "Address proof" },
  { value: "REFERRAL_LETTER", label: "Referral letter" },
  { value: "PREVIOUS_REPORT", label: "Previous report" },
  { value: "OTHER", label: "Other" },
];
// REFERENCE is not in the list above: it is the separate "Reference documents" section, saved with the visit (patient_documents.visit_id).
export const PATIENT_DOCUMENT_LABELS = { ...Object.fromEntries(PATIENT_DOCUMENT_TYPES.map((t) => [t.value, t.label])), REFERENCE: "Reference document" };
export const PATIENT_DOCUMENT_PURPOSE = "PATIENT_DOCUMENT";
export const MAX_PATIENT_DOCUMENTS = 20; // active documents per patient
export const MAX_NEW_DOCUMENTS = 10; // attached by one save

// The identifiers that can be revealed / cleared (ids = Aadhaar, ABHA, the other ID).
export const ID_FIELDS = ["aadhaar", "abha", "otherId"];

// UHID = prefix + zero-padded number, e.g. UH0000001. Never restarts (year 0). The clinic's real format is open decision D3
// in doc/plan/plan-patient-registration.md; these are the defaults until it is answered (the prefix becomes an app setting in P1).
export const UHID_DEFAULT_PREFIX = "UH";
export const UHID_WIDTH = 7;

export function formatUhid(number, prefix = UHID_DEFAULT_PREFIX, width = UHID_WIDTH) {
  return `${prefix}${String(number).padStart(width, "0")}`;
}
