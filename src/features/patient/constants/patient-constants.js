// Numbering for the clinic. One owner: sequenceService (document_sequences, CLAUDE.md rule 11); never MAX()+1.
// Document types are plain strings in document_sequences, so nothing to migrate. Only PATIENT_UHID is issued today;
// the others are reserved so a later module cannot reuse the name for something else.
export const CLINIC_DOCUMENT_TYPES = {
  PATIENT_UHID: "PATIENT_UHID",
  OP_VISIT: "OP_VISIT",
  INVOICE: "INVOICE",
  PAYMENT: "PAYMENT",
};

// UHID = prefix + zero-padded number, e.g. UH0000001. Never restarts (year 0). The clinic's real format is open decision D3
// in doc/plan/plan-patient-registration.md; these are the defaults until it is answered (the prefix becomes an app setting in P1).
export const UHID_DEFAULT_PREFIX = "UH";
export const UHID_WIDTH = 7;

export function formatUhid(number, prefix = UHID_DEFAULT_PREFIX, width = UHID_WIDTH) {
  return `${prefix}${String(number).padStart(width, "0")}`;
}
