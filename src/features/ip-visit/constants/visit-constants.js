// A direct consultation fee: entered on Visit entry with no procedure; the amount is pre-filled from the Consultation fee master of that fee type.
export const DIRECT_FEES = {
  NEW: { value: "NEW", feeType: "CONSULTATION_NEW", name: "Consultation fee (new)" },
  REVISIT: { value: "REVISIT", feeType: "CONSULTATION_REVISIT", name: "Consultation fee (revisit)" },
};

// What a direct fee's service line stores in place of a procedure's code, group and category.
export const DIRECT_LINE = { code: "CONS", group: "Consulting fees", category: "Consulting fees" };

export const paths = {
  home: "/ip/visits",
  patient: (number) => `/ip/visits?patient=${encodeURIComponent(number)}`,
  settings: "/settings/ip/visit-categories",
};
