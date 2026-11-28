// Fixed lists shared by the shift validation, form and table. Not a master: the kind enum of migration 0052.
export const SHIFT_KINDS = ["WORK", "WEEKLY_OFF", "OTHER_OFF"];
export const SHIFT_KIND_LABELS = { WORK: "Work shift", WEEKLY_OFF: "Weekly off", OTHER_OFF: "Other off" };

// The department matrix of one shift holds at most this many departments (a campus has far fewer).
export const MAX_SHIFT_DEPARTMENTS = 300;
