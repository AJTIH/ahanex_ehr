// Names used by the leave application rules, the service and the screens. No server code: client components import it too.

// The approval document kinds a leave application is sent as (the leave service chooses between them when the application is sent).
export const LEAVE_KIND = "LEAVE";
export const LEAVE_DIRECTOR_KIND = "LEAVE_DIRECTOR";

export const APPLICATION_STATUS = {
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

export const SESSIONS = ["FULL", "FIRST_HALF", "SECOND_HALF"];
export const SESSION_LABELS = { FULL: "Full day", FIRST_HALF: "First half", SECOND_HALF: "Second half" };

// Flags an application can carry for the approvers (the order is the display order). The first four add or explain approval steps; the rest inform them.
export const LEAVE_FLAGS = {
  LATE: "LATE",
  PROVISIONAL: "PROVISIONAL",
  OVER_DIRECTOR_DAYS: "OVER_DIRECTOR_DAYS",
  DIRECTOR_TYPE: "DIRECTOR_TYPE",
  OVER_WINDOW: "OVER_WINDOW",
  ROSTER_MISSING: "ROSTER_MISSING",
  CERTIFICATE_REQUIRED: "CERTIFICATE_REQUIRED",
};
export const FLAG_ORDER = Object.keys(LEAVE_FLAGS);
export const FLAG_LABELS = {
  LATE: "Late application",
  PROVISIONAL: "Taken before applying",
  OVER_DIRECTOR_DAYS: "Long leave",
  DIRECTOR_TYPE: "Needs the Director",
  OVER_WINDOW: "Over the window limit",
  ROSTER_MISSING: "Not rostered",
  CERTIFICATE_REQUIRED: "Certificate needed",
};

// The leave types the policy's special rules talk about (resolved to ids per campus by code; no other rule matches a type by its code).
export const TYPE_CODES = { CASUAL: "CL", ANNUAL: "AL", LWP: "LWP", SICK: "SL" };

// Credit modes that keep a balance a request is checked against; NONE is checked only when the employee has ledger rows for the type.
export const BALANCE_MODES = new Set(["MONTHLY", "ON_COMPLETION", "YEARLY"]);

// Day kinds of a leave_application_days row.
export const DAY_KINDS = { LEAVE: "LEAVE", HALF_LEAVE: "HALF_LEAVE", HOLIDAY: "HOLIDAY", WEEKLY_OFF: "WEEKLY_OFF", OFF: "OFF" };

export const MAX_RANGE_DAYS = 366;
