export const paths = {
  queue: "/clinic/consultations",
  record: (visitId) => `/clinic/consultations/${visitId}`,
};

// How many earlier consultations of the patient the record page shows next to the form.
export const HISTORY_LIMIT = 8;

export const STATUS_LABELS = { WAITING: "Waiting", IN_PROGRESS: "In progress", COMPLETED: "Completed" };
