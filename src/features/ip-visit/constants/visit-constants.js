// The consultation charge: entered on Visit entry with no procedure; the amount is typed by the desk. It does not use the OP Consultation fee master.
export const DIRECT_FEES = {
  CHARGE: { value: "CHARGE", name: "IP consultation charge" },
};

// What a direct fee's service line stores in place of a procedure's code, group and category.
export const DIRECT_LINE = { code: "CONS", group: "Consulting fees", category: "Consulting fees" };

export const paths = {
  home: "/ip/visits",
  patient: (number) => `/ip/visits?patient=${encodeURIComponent(number)}`,
  settings: "/settings/ip/visit-categories",
};
