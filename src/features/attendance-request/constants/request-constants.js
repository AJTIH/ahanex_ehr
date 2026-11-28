// Names used by the missed-punch regularisation and one-hour permission requests (release AR1): the rules, the services and the screens. No server code: client
// components import it too.

// The approval document kinds a missed-punch request is sent as (the chain depends on how many the employee has made; see chooseMissedPunchKind).
export const REGULARIZATION_KINDS = {
  LEVEL1: "MISSED_PUNCH", // head of department, HR
  LEVEL2: "MISSED_PUNCH_L2", // head of department, HR, IT, SMO
  LEVEL3: "MISSED_PUNCH_L3", // ... and management
  MONTH: "MISSED_PUNCH_MONTH", // head of department, HR, management: a level-1 request that is more than the free number in its month
};
export const ONE_HOUR_KIND = "ONE_HOUR"; // the incharge, or the head of department when there is no incharge
export const ONE_HOUR_HEAD_KIND = "ONE_HOUR_HEAD"; // a head of department's own request: HR names who decides (for example the Head of HR)

// What an approval request is about (the subject type of its document kind).
export const SUBJECT_TYPES = { REGULARIZATION: "attendance_regularization", ONE_HOUR: "one_hour_permission" };

// document_sequences types, and the letters of the printed number.
export const SEQUENCE_TYPES = { REGULARIZATION: "REGULARIZATION", ONE_HOUR: "ONE_HOUR" };
export const NUMBER_PREFIX = { REGULARIZATION: "MP", ONE_HOUR: "OH" };

export const REQUEST_STATUS = {
  PENDING: "PENDING",
  APPROVED: "APPROVED",
  REJECTED: "REJECTED",
  RETURNED: "RETURNED",
  WITHDRAWN: "WITHDRAWN",
  CANCELLED: "CANCELLED",
};
export const STATUS_LABELS = {
  PENDING: "Waiting for approval",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  RETURNED: "Returned for correction",
  WITHDRAWN: "Withdrawn",
  CANCELLED: "Cancelled",
};
// A request holds its day (and counts towards the year's limits) while it is waiting or approved.
export const LIVE_STATUSES = ["PENDING", "APPROVED"];

// Which punch the employee missed.
export const MISSING = { IN: "IN", OUT: "OUT", BOTH: "BOTH" };
export const MISSING_LABELS = { IN: "The in punch (when I came)", OUT: "The out punch (when I left)", BOTH: "Both punches" };

// The one hour of a one-hour permission: the last 60 minutes of the shift (the request type itself, not a policy number).
export const PERMITTED_MINUTES = 60;

export const REASON_MIN = 3;
export const REASON_MAX = 500;

// LV-style printed number: MP-2027-000012.
export const requestLabel = (prefix, year, no) => `${prefix}-${year}-${String(no).padStart(6, "0")}`;
