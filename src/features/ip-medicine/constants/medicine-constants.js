export const ROUTES = [
  { value: "ORAL", label: "Oral" },
  { value: "IV", label: "IV" },
  { value: "IM", label: "IM" },
  { value: "SC", label: "SC" },
  { value: "TOPICAL", label: "Topical" },
  { value: "INHALATION", label: "Inhalation" },
  { value: "OTHER", label: "Other" },
];
export const TIMINGS = [
  { value: "ANY", label: "Any time" },
  { value: "BEFORE", label: "Before food" },
  { value: "AFTER", label: "After food" },
];
export const DOSE_STATUSES = [
  { value: "GIVEN", label: "Given" },
  { value: "NOT_GIVEN", label: "Not given" },
  { value: "HELD", label: "Held" },
  { value: "REFUSED", label: "Refused" },
];
export const MAX_DURATION_DAYS = 31;

const labelsOf = (list) => Object.fromEntries(list.map((x) => [x.value, x.label]));
export const LABELS = { route: labelsOf(ROUTES), timing: labelsOf(TIMINGS), dose: { ...labelsOf(DOSE_STATUSES), PENDING: "Due", CANCELLED: "Cancelled" } };
export const paths = { home: "/ip/medicines", admission: (id) => `/ip/admissions/${id}/medicines` };
