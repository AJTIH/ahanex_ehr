// The kinds of request an employee can raise about attendance and leave. Pure data, read by the later leave / attendance modules
// (no screen of its own). The keys are stored by those modules, so they never change; only the labels may be reworded.
export const REQUEST_TYPES = {
  LEAVE: "Leave",
  HALF_DAY_LEAVE: "Half-day leave",
  MISSED_PUNCH: "Missed punch",
  ONE_HOUR_PERMISSION: "One-hour permission",
  ON_DUTY: "On duty",
  COMPENSATORY_OFF: "Compensatory off",
};

export const REQUEST_TYPE_KEYS = Object.keys(REQUEST_TYPES);
