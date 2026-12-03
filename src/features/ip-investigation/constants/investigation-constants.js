export const PRIORITIES = [
  { value: "ROUTINE", label: "Routine" },
  { value: "URGENT", label: "Urgent" },
  { value: "STAT", label: "STAT (now)" },
];
export const FLAGS = [
  { value: "NORMAL", label: "Normal" },
  { value: "ABNORMAL", label: "Abnormal" },
  { value: "CRITICAL", label: "Critical" },
];
export const STATUS_LABELS = { ORDERED: "Ordered", COLLECTED: "Collected / done", RESULTED: "Result entered", APPROVED: "Approved", CANCELLED: "Cancelled" };
export const LABELS = {
  priority: Object.fromEntries(PRIORITIES.map((p) => [p.value, p.label])),
  flag: Object.fromEntries(FLAGS.map((f) => [f.value, f.label])),
  status: STATUS_LABELS,
};
// The statuses in which the test is charged to the admission.
export const CHARGED_STATUSES = ["COLLECTED", "RESULTED", "APPROVED"];
export const paths = { home: "/ip/investigations", admission: (id) => `/ip/admissions/${id}/investigations` };
