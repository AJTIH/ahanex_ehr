// Display vocabulary for the Task module screens. Status, priority and project-health values are
// the stable codes; labels and theme classes live here so every view (list, board, calendar,
// timeline, dashboard) renders them the same way. Classes use theme tokens only (no hex).

// Task status — also the board columns, in order.
export const TASK_STATUSES = [
  {code: "TODO", label: "To do", dot: "bg-muted-foreground/60"},
  {code: "IN_PROGRESS", label: "In progress", dot: "bg-chart-1"},
  {code: "BLOCKED", label: "Blocked", dot: "bg-destructive"},
  {code: "DONE", label: "Done", dot: "bg-chart-2"},
];

export const TASK_PRIORITIES = [
  {code: "CRITICAL", label: "Critical", badge: "bg-destructive/10 text-destructive dark:bg-destructive/20"},
  {code: "HIGH", label: "High", badge: "bg-chart-4/15 text-chart-4"},
  {code: "MEDIUM", label: "Medium", badge: "bg-chart-3/15 text-chart-3"},
  {code: "LOW", label: "Low", badge: "bg-muted text-muted-foreground"},
];

export const PROJECT_HEALTH = [
  {code: "ON_TRACK", label: "On track", dot: "bg-chart-2"},
  {code: "AT_RISK", label: "At risk", dot: "bg-chart-4"},
  {code: "OFF_TRACK", label: "Off track", dot: "bg-destructive"},
  {code: "ON_HOLD", label: "On hold", dot: "bg-muted-foreground/60"},
];

// Where a piece of work comes from — drives the "assigned by" filter and the source chip.
export const WORK_SOURCES = [
  {code: "MANAGEMENT", label: "Management"},
  {code: "OPERATIONS", label: "Operations"},
  {code: "DEPARTMENT", label: "Own department"},
  {code: "RECURRING", label: "Recurring job"},
];

// Project accent colours: a class pair per theme chart token, so a project keeps one colour in light and dark.
export const PROJECT_ACCENTS = {
  1: {bar: "bg-chart-1", soft: "bg-chart-1/15 text-chart-1", border: "border-l-chart-1"},
  2: {bar: "bg-chart-2", soft: "bg-chart-2/15 text-chart-2", border: "border-l-chart-2"},
  3: {bar: "bg-chart-3", soft: "bg-chart-3/15 text-chart-3", border: "border-l-chart-3"},
  4: {bar: "bg-chart-4", soft: "bg-chart-4/15 text-chart-4", border: "border-l-chart-4"},
  5: {bar: "bg-chart-5", soft: "bg-chart-5/15 text-chart-5", border: "border-l-chart-5"},
};

export const RECURRENCE_FREQUENCIES = [
  {code: "DAILY", label: "Daily"},
  {code: "WEEKLY", label: "Weekly"},
  {code: "MONTHLY", label: "Monthly"},
  {code: "QUARTERLY", label: "Quarterly"},
  {code: "YEARLY", label: "Yearly"},
];

export const JOB_TYPES = [
  {code: "ROUND", label: "Daily round"},
  {code: "PM", label: "Preventive maintenance"},
  {code: "INSPECTION", label: "Inspection / audit"},
  {code: "REPORT", label: "Periodic report"},
];

export const PRIVACY_OPTIONS = [
  {code: "REQUEST", label: "Membership by request", description: "A member has to request to join this team."},
  {code: "PRIVATE", label: "Private", description: "A member must be invited to join this team."},
  {code: "PUBLIC", label: "Visible to the whole campus", description: "Anyone on the campus can find and join this team."},
];

export const lookup = (list, code) => list.find((item) => item.code === code) ?? list[0];
