// The kinds of fee the clinic charges at the front desk. REGISTRATION is charged once, when a new patient is registered, and never
// depends on the doctor. The two CONSULTATION types are charged per visit: NEW for a patient's first visit with the clinic's
// registration, REVISIT for a returning patient. Money is DECIMAL(10,2) in the database and a string with two decimals in code.
export const FEE_TYPES = {
  REGISTRATION: { value: "REGISTRATION", label: "Registration fee", short: "Registration", perDoctor: false, help: "Charged once, when a new patient is registered." },
  CONSULTATION_NEW: { value: "CONSULTATION_NEW", label: "Consultation fee — new patient", short: "New consultation", perDoctor: true, help: "Charged for the visit of a newly registered patient." },
  CONSULTATION_REVISIT: { value: "CONSULTATION_REVISIT", label: "Consultation fee — revisit", short: "Revisit", perDoctor: true, help: "Charged for the visit of a returning patient." },
};

export const FEE_TYPE_VALUES = Object.keys(FEE_TYPES);

export const feesPath = "/settings/clinic/fees";
