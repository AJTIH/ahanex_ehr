// Attendance rules master and the day-status engine (design: doc/plan/design-hrm-attendance-punches.md). Plain values only; no I/O.

// Bounds of every number on the rules form (whole numbers; the database CHECKs match).
export const RULE_BOUNDS = Object.freeze({
  graceDay: [0, 240],
  graceMonth: [0, 2400],
  earlyTolerance: [0, 240],
  doubleTap: [0, 30],
  windowBefore: [0, 720],
  windowAfter: [0, 720],
  regularizeDays: [0, 31],
});

export const PENALTY = Object.freeze({ NONE: "NONE", HALF_DAY: "HALF_DAY" });
export const PENALTY_LABEL = Object.freeze({ NONE: "Nothing", HALF_DAY: "Half a day" });
export const MISSED_TREATMENT = Object.freeze({ UNAUTHORIZED_ABSENCE: "UNAUTHORIZED_ABSENCE", FLAG_ONLY: "FLAG_ONLY" });
export const MISSED_TREATMENT_LABEL = Object.freeze({ UNAUTHORIZED_ABSENCE: "Unauthorised absence unless regularised", FLAG_ONLY: "Only flagged" });

// The statuses of one day (what the employee screen and the examples show).
export const DAY_STATUS = Object.freeze({
  PRESENT: "PRESENT",
  PRESENT_LATE_GRACE: "PRESENT_LATE_GRACE",
  LATE_NO_REASON: "LATE_NO_REASON",
  EARLY_GOING: "EARLY_GOING",
  LATE_AND_EARLY: "LATE_AND_EARLY",
  MISSED_PUNCH: "MISSED_PUNCH",
  ABSENT: "ABSENT",
  IN_PROGRESS: "IN_PROGRESS",
  WEEK_OFF: "WEEK_OFF",
  OTHER_OFF: "OTHER_OFF",
  WORKED_ON_OFF: "WORKED_ON_OFF",
  HOLIDAY: "HOLIDAY",
  NOT_ROSTERED: "NOT_ROSTERED",
  NOT_JOINED: "NOT_JOINED",
  RESIGNED: "RESIGNED",
  FUTURE: "FUTURE",
  ON_LEAVE: "ON_LEAVE", // a full day of approved leave
  HALF_LEAVE: "HALF_LEAVE", // half a day of approved leave, the rest worked (punches)
  HALF_LEAVE_NO_PUNCH: "HALF_LEAVE_NO_PUNCH", // half a day of approved leave and no punch at all
  REGULARISED: "REGULARISED", // an absent / missed-punch day whose regularisation request was approved (code MPP): counts as present, no deduction
});

export const STATUS_LABEL = Object.freeze({
  PRESENT: "Present",
  PRESENT_LATE_GRACE: "Present, late within grace",
  LATE_NO_REASON: "Late without valid reason",
  EARLY_GOING: "Early going",
  LATE_AND_EARLY: "Late and early",
  MISSED_PUNCH: "Missed punch",
  ABSENT: "Absent",
  IN_PROGRESS: "In progress",
  WEEK_OFF: "Week off",
  OTHER_OFF: "Day off",
  WORKED_ON_OFF: "Worked on an off day",
  HOLIDAY: "Holiday",
  NOT_ROSTERED: "Not rostered",
  NOT_JOINED: "Not joined",
  RESIGNED: "Resigned",
  FUTURE: "Upcoming",
  ON_LEAVE: "On leave",
  HALF_LEAVE: "Half day leave",
  HALF_LEAVE_NO_PUNCH: "Half day leave, no punch",
  REGULARISED: "Missed punch regularised",
});

// The values of the Default rule set: the policy document (HR Policy - TMC Draft 2, "Late arrivals & early goings", "Attendance punching") where it
// gives a number, otherwise the assumptions of the design (A1-A4). Used by the form for a new rule and by the tests; the database holds the real values.
export const DEFAULT_RULE_VALUES = Object.freeze({
  lateGraceDayMinutes: 30,
  lateGraceMonthMinutes: 90,
  latePenalty: "HALF_DAY",
  earlyToleranceMinutes: 0,
  earlyPenalty: "HALF_DAY",
  missedPunchTreatment: "UNAUTHORIZED_ABSENCE",
  regularizeWithinDays: 2,
  doubleTapMinutes: 5,
  windowBeforeMinutes: 120,
  windowAfterMinutes: 240,
});

// The day the worked examples are computed for (a Wednesday; the date itself never shows).
export const SAMPLE_DATE = "2027-03-03";
export const RULES_PAGE_PATH = "/settings/hrm/attendance-rules";

// The attendance codes HR uses on its sheet (HR list, 2026-11-25), with their words. The legend of the sheet shows these words. The codes the screen
// can produce today are marked (*); the rest (on duty, requests, resignation processing ...) arrive with the modules that decide them. A day of APPROVED leave
// shows the code of its leave type (the three codes on the Leave types screen; a type with none shows its own code, and the legend then uses the type's name);
// UA is an absence nobody put right in time. The last four are our own, for what the HR list has no code for.
export const HR_CODE_LABEL = Object.freeze({
  A: "Absent without permission", // *
  UA: "Unauthorised absence", // *
  P: "Present", // *
  LWP: "Approved leave without pay", // *
  NJ: "Not joined", // *
  RD: "Resigned", // *
  ESI: "ESI leave", // *
  HD: "Half day LOP", // *
  CHD: "Calculated half day",
  EGHD: "Early going half day", // *
  WOFF: "Weekly off", // *
  COFF: "Compensatory off", // *
  NOFF: "Night off", // *
  SL: "Sick leave", // *
  HSL: "Half day sick leave", // *
  CL: "Casual leave", // *
  HCL: "Half day casual leave", // *
  EL: "Earn leave", // *
  H: "Holiday", // *
  OHP: "One hour request present", // *
  ODP: "On duty present",
  MPP: "Miss punch request present", // *
  HP: "Holiday present", // *
  ML: "Maternity leave", // *
  LC: "Late coming", // *
  OBS: "On observation",
  HDCL: "Half day CL without punch", // *
  HDSL: "Half day SL without punch", // *
  DOFF: "Duty off",
  MP: "Missed punch (flagged only)", // our own: the rule flags a missed punch without treating it as an absence
  NR: "Not rostered", // our own: no published duty plan for the day
  IP: "In progress", // our own: the shift is not over yet
  "-": "Upcoming", // our own: the day has not come
});

// The HR code of a day. Late within the grace is still P (the LIN figure shows the grace used); late beyond it, and late together with an early going, is LC
// (the EGO figure shows the early going); an early going is EGHD; a missed punch is A - an absence unless it is regularised - or, when the rule only flags
// it, MP; work on an off day keeps the off day's code (WOFF, NOFF) except on a holiday, which is HP.
// An approved regularisation of a missed punch is MPP; a present day on which the one-hour permission was used (the person left in the permitted hour) is OHP.
export function statusCodeOf(status, { planKind = null, missedPunchTreatment = "UNAUTHORIZED_ABSENCE", unauthorised = false, leaveCode = null, permissionUsed = false } = {}) {
  switch (status) {
    case "ON_LEAVE":
    case "HALF_LEAVE":
    case "HALF_LEAVE_NO_PUNCH":
      return leaveCode ?? "";
    case "PRESENT":
    case "PRESENT_LATE_GRACE":
      return permissionUsed ? "OHP" : "P";
    case "REGULARISED":
      return "MPP";
    case "LATE_NO_REASON":
    case "LATE_AND_EARLY":
      return "LC";
    case "EARLY_GOING":
      return "EGHD";
    case "MISSED_PUNCH":
      return missedPunchTreatment === "FLAG_ONLY" ? "MP" : unauthorised ? "UA" : "A";
    case "ABSENT":
      return unauthorised ? "UA" : "A";
    case "WEEK_OFF":
      return "WOFF";
    case "OTHER_OFF":
      return "NOFF";
    case "WORKED_ON_OFF":
      return planKind === "HOLIDAY" ? "HP" : planKind === "OTHER_OFF" ? "NOFF" : "WOFF";
    case "HOLIDAY":
      return "H";
    case "NOT_JOINED":
      return "NJ";
    case "RESIGNED":
      return "RD";
    case "NOT_ROSTERED":
      return "NR";
    case "IN_PROGRESS":
      return "IP";
    case "FUTURE":
      return "-";
    default:
      return "";
  }
}

// The tint of a whole day row on the attendance sheet (theme tokens only, readable in light and dark): green for an off day, amber for a holiday or work on an
// off day, red for a day that costs the employee something or needs regularising, a soft primary tint for leave. A tint is never the only signal: the code and its words are on the row.
export const ROW_TINT_CLASS = Object.freeze({
  WEEK_OFF: "bg-chart-2/10",
  OTHER_OFF: "bg-chart-2/10",
  HOLIDAY: "bg-warning/10",
  WORKED_ON_OFF: "bg-warning/10",
  LATE_NO_REASON: "bg-destructive/10",
  EARLY_GOING: "bg-destructive/10",
  LATE_AND_EARLY: "bg-destructive/10",
  MISSED_PUNCH: "bg-destructive/10",
  ABSENT: "bg-destructive/10",
  ON_LEAVE: "bg-primary/10",
  HALF_LEAVE: "bg-primary/10",
  HALF_LEAVE_NO_PUNCH: "bg-primary/10",
  REGULARISED: "bg-primary/10",
});

// The statuses whose sentence is worth a line on the sheet itself (the others read from the code alone).
export const EXPLAINED_STATUSES = Object.freeze(["PRESENT_LATE_GRACE", "LATE_NO_REASON", "EARLY_GOING", "LATE_AND_EARLY", "MISSED_PUNCH", "ABSENT", "WORKED_ON_OFF", "ON_LEAVE", "HALF_LEAVE", "HALF_LEAVE_NO_PUNCH", "REGULARISED"]);

// Colour of a status badge (theme tokens only): good, warning, bad, or neutral.
const GOOD = "border-transparent bg-chart-2/15 text-chart-2";
const WARN = "border-transparent bg-chart-3/15 text-chart-3";
const BAD = "border-transparent bg-destructive/15 text-destructive";
const NEUTRAL = "border-transparent bg-muted text-muted-foreground";
export const STATUS_TONE_CLASS = Object.freeze({
  PRESENT: GOOD,
  PRESENT_LATE_GRACE: GOOD,
  LATE_NO_REASON: WARN,
  EARLY_GOING: WARN,
  LATE_AND_EARLY: WARN,
  MISSED_PUNCH: BAD,
  ABSENT: BAD,
  IN_PROGRESS: NEUTRAL,
  WEEK_OFF: NEUTRAL,
  OTHER_OFF: NEUTRAL,
  WORKED_ON_OFF: WARN,
  HOLIDAY: NEUTRAL,
  NOT_ROSTERED: NEUTRAL,
  NOT_JOINED: NEUTRAL,
  RESIGNED: NEUTRAL,
  FUTURE: NEUTRAL,
  ON_LEAVE: "border-transparent bg-primary/15 text-primary",
  HALF_LEAVE: "border-transparent bg-primary/15 text-primary",
  HALF_LEAVE_NO_PUNCH: "border-transparent bg-primary/15 text-primary",
  REGULARISED: "border-transparent bg-primary/15 text-primary",
});
