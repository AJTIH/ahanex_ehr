// TEMPORARY sample data for the Task module design screens. It stands in for the task engine
// (doc/plan/phase-1-platform-foundation.md M4) so the layouts can be reviewed; replace with
// service calls when the engine exists. Nothing here is real hospital data.

export const TODAY = "2026-11-10";
export const CURRENT_USER_ID = "p1";

export const PEOPLE = [
  {id: "p1", name: "Ajith Arjun", department: "IT", initials: "AA"},
  {id: "p2", name: "Meera Nair", department: "Nursing", initials: "MN"},
  {id: "p3", name: "Rahul Menon", department: "Biomedical", initials: "RM"},
  {id: "p4", name: "Divya Pillai", department: "Housekeeping", initials: "DP"},
  {id: "p5", name: "Suresh Kumar", department: "Maintenance", initials: "SK"},
  {id: "p6", name: "Anitha George", department: "Accounts", initials: "AG"},
  {id: "p7", name: "Joseph Thomas", department: "Operations", initials: "JT"},
  {id: "p8", name: "Lekha Varma", department: "Projects", initials: "LV"},
];

export const DEPARTMENTS = ["IT", "Nursing", "Biomedical", "Housekeeping", "Maintenance", "Accounts", "Operations", "Projects"];

export const PEOPLE_BY_ID = Object.fromEntries(PEOPLE.map((p) => [p.id, p]));

export const PROJECTS = [
  {
    id: "nabh-2027",
    name: "NABH accreditation 2027",
    department: "Nursing",
    kind: "Project",
    ownerId: "p2",
    memberIds: ["p2", "p7", "p4", "p1"],
    health: "AT_RISK",
    progress: 42,
    start: "2026-09-01",
    due: "2027-03-31",
    accent: 1,
    description: "Nursing-led readiness for the NABH re-accreditation: policies, evidence files, mock audits and staff training.",
  },
  {
    id: "it-support",
    name: "IT support requests",
    department: "IT",
    kind: "Request queue",
    ownerId: "p1",
    memberIds: ["p1", "p5"],
    health: "ON_TRACK",
    progress: 16,
    start: "2026-11-01",
    due: "2026-12-08",
    accent: 4,
    description: "Everything raised to the IT help desk: EHR, network, access and hardware.",
  },
  {
    id: "bme-pm-2026",
    name: "Biomedical PM schedule 2026",
    department: "Biomedical",
    kind: "Project",
    ownerId: "p3",
    memberIds: ["p3", "p5", "p7"],
    health: "ON_TRACK",
    progress: 68,
    start: "2026-01-05",
    due: "2026-12-31",
    accent: 2,
    description: "Preventive maintenance and calibration of clinical equipment across the campus.",
  },
  {
    id: "ot-hvac",
    name: "OT complex HVAC upgrade",
    department: "Maintenance",
    kind: "Project",
    ownerId: "p5",
    memberIds: ["p5", "p8", "p6"],
    health: "OFF_TRACK",
    progress: 24,
    start: "2026-08-15",
    due: "2027-01-20",
    accent: 5,
    description: "Replace air-handling units in the operation theatre complex without interrupting scheduled lists.",
  },
  {
    id: "housekeeping-audit",
    name: "Housekeeping quality drive",
    department: "Housekeeping",
    kind: "Project",
    ownerId: "p4",
    memberIds: ["p4", "p2"],
    health: "ON_TRACK",
    progress: 55,
    start: "2026-10-01",
    due: "2026-12-15",
    accent: 3,
    description: "Ward-wise cleanliness audits and corrective actions.",
  },
  {
    id: "vendor-contracts",
    name: "Vendor and contractor management",
    department: "Accounts",
    kind: "Project",
    ownerId: "p6",
    memberIds: ["p6", "p7"],
    health: "ON_HOLD",
    progress: 30,
    start: "2026-07-01",
    due: "2027-06-30",
    accent: 3,
    description: "Contract renewals, compliance and annual cost tracking for external vendors.",
  },
];

export const PROJECTS_BY_ID = Object.fromEntries(PROJECTS.map((p) => [p.id, p]));

export const PORTFOLIOS = [
  {id: "accreditation", name: "Accreditation & compliance", ownerId: "p7", projectIds: ["nabh-2027", "housekeeping-audit"]},
  {id: "campus-ops", name: "Campus operations", ownerId: "p7", projectIds: ["ot-hvac", "bme-pm-2026", "it-support"]},
  {id: "finance-vendors", name: "Finance & vendors", ownerId: "p6", projectIds: ["vendor-contracts"]},
];

// status: TODO | IN_PROGRESS | BLOCKED | DONE   priority: CRITICAL | HIGH | MEDIUM | LOW
// source: MANAGEMENT | OPERATIONS | DEPARTMENT | RECURRING
export const TASKS = [
  {id: "T-1042", title: "EHR login failure — nursing station 3B", projectId: "it-support", status: "TODO", priority: "CRITICAL", assigneeId: "p1", assignedBy: "p2", source: "OPERATIONS", start: "2026-11-10", due: "2026-11-12", labels: ["Software"], subtasks: [2, 3], comments: 4, estimateMinutes: 120},
  {id: "T-1043", title: "New hire laptop setup — radiology dept", projectId: "it-support", status: "DONE", priority: "HIGH", assigneeId: "p1", assignedBy: "p7", source: "DEPARTMENT", start: "2026-11-09", due: "2026-11-13", labels: ["Hardware"], subtasks: [1, 1], comments: 1, estimateMinutes: 90},
  {id: "T-1044", title: "VPN access request — remote care coordinator", projectId: "it-support", status: "IN_PROGRESS", priority: "HIGH", assigneeId: null, assignedBy: "p7", source: "OPERATIONS", start: "2026-11-11", due: "2026-11-14", labels: ["Access & permissions"], subtasks: [0, 0], comments: 0, estimateMinutes: 45},
  {id: "T-1045", title: "Intermittent Wi-Fi drops in ICU", projectId: "it-support", status: "IN_PROGRESS", priority: "CRITICAL", assigneeId: "p5", assignedBy: "p2", source: "OPERATIONS", start: "2026-11-12", due: "2026-11-17", labels: ["Network"], subtasks: [1, 3], comments: 2, estimateMinutes: 240},
  {id: "T-1046", title: "Printer offline — pharmacy", projectId: "it-support", status: "DONE", priority: "MEDIUM", assigneeId: null, assignedBy: "p4", source: "DEPARTMENT", start: "2026-11-10", due: "2026-11-10", labels: ["Hardware"], subtasks: [0, 0], comments: 0, estimateMinutes: 30},

  {id: "T-1101", title: "Update patient-safety policy manual", projectId: "nabh-2027", status: "IN_PROGRESS", priority: "HIGH", assigneeId: "p2", assignedBy: "p7", source: "MANAGEMENT", start: "2026-11-03", due: "2026-11-20", labels: ["Policy"], subtasks: [3, 5], comments: 6, estimateMinutes: 600},
  {id: "T-1102", title: "Collect infection-control evidence from all wards", projectId: "nabh-2027", status: "TODO", priority: "HIGH", assigneeId: "p2", assignedBy: "p7", source: "MANAGEMENT", start: "2026-11-11", due: "2026-11-27", labels: ["Evidence"], subtasks: [0, 6], comments: 1, estimateMinutes: 480},
  {id: "T-1103", title: "Mock NABH audit — surgical wards", projectId: "nabh-2027", status: "TODO", priority: "MEDIUM", assigneeId: "p8", assignedBy: "p7", source: "MANAGEMENT", start: "2026-12-01", due: "2026-12-05", labels: ["Audit"], subtasks: [0, 0], comments: 0, estimateMinutes: 960},
  {id: "T-1104", title: "Nursing staff orientation on new medication-safety SOP", projectId: "nabh-2027", status: "BLOCKED", priority: "MEDIUM", assigneeId: "p2", assignedBy: "p2", source: "DEPARTMENT", start: "2026-11-05", due: "2026-11-09", labels: ["Training"], subtasks: [1, 2], comments: 3, estimateMinutes: 300},

  {id: "T-1201", title: "Calibrate infusion pumps — Ward 4", projectId: "bme-pm-2026", status: "IN_PROGRESS", priority: "HIGH", assigneeId: "p3", assignedBy: "p3", source: "RECURRING", start: "2026-11-10", due: "2026-11-11", labels: ["PM"], subtasks: [4, 12], comments: 0, estimateMinutes: 360},
  {id: "T-1202", title: "Ventilator PM — ICU bays 1 to 6", projectId: "bme-pm-2026", status: "TODO", priority: "CRITICAL", assigneeId: "p3", assignedBy: "p7", source: "RECURRING", start: "2026-11-13", due: "2026-11-14", labels: ["PM", "Critical care"], subtasks: [0, 6], comments: 0, estimateMinutes: 480},
  {id: "T-1203", title: "Defibrillator readiness check — all crash carts", projectId: "bme-pm-2026", status: "DONE", priority: "HIGH", assigneeId: "p3", assignedBy: "p3", source: "RECURRING", start: "2026-11-02", due: "2026-11-04", labels: ["PM"], subtasks: [8, 8], comments: 2, estimateMinutes: 240},

  {id: "T-1301", title: "Approve revised AHU vendor quotation", projectId: "ot-hvac", status: "BLOCKED", priority: "CRITICAL", assigneeId: "p6", assignedBy: "p5", source: "OPERATIONS", start: "2026-11-02", due: "2026-11-08", labels: ["Procurement"], subtasks: [0, 1], comments: 5, estimateMinutes: 60},
  {id: "T-1302", title: "Shutdown plan for OT-2 during AHU swap", projectId: "ot-hvac", status: "IN_PROGRESS", priority: "HIGH", assigneeId: "p5", assignedBy: "p7", source: "MANAGEMENT", start: "2026-11-09", due: "2026-11-18", labels: ["Planning"], subtasks: [2, 4], comments: 3, estimateMinutes: 420},

  {id: "T-1401", title: "Ward 2 cleanliness audit and corrective actions", projectId: "housekeeping-audit", status: "IN_PROGRESS", priority: "MEDIUM", assigneeId: "p4", assignedBy: "p2", source: "DEPARTMENT", start: "2026-11-09", due: "2026-11-13", labels: ["Audit"], subtasks: [2, 3], comments: 1, estimateMinutes: 180},
  {id: "T-1501", title: "SecureBackup renewal — review terms", projectId: "vendor-contracts", status: "TODO", priority: "LOW", assigneeId: "p6", assignedBy: "p7", source: "MANAGEMENT", start: "2026-11-24", due: "2026-12-04", labels: ["Contract"], subtasks: [0, 0], comments: 0, estimateMinutes: 120},
];

// Recurring jobs: daily rounds and preventive maintenance that generate a task each time they fall due.
export const RECURRING_JOBS = [
  {id: "R-01", name: "Generator room daily round", type: "ROUND", department: "Maintenance", assigneeId: "p5", frequency: "DAILY", detail: "Every day · 06:00", nextRun: "2026-11-11", lastResult: "Completed", active: true, location: "Utility block · Basement"},
  {id: "R-02", name: "Ward housekeeping inspection", type: "ROUND", department: "Housekeeping", assigneeId: "p4", frequency: "DAILY", detail: "Every day · 09:30", nextRun: "2026-11-11", lastResult: "Completed", active: true, location: "Inpatient tower · Floors 1–6"},
  {id: "R-03", name: "Infusion pump calibration", type: "PM", department: "Biomedical", assigneeId: "p3", frequency: "QUARTERLY", detail: "Every 3 months · 1st Monday", nextRun: "2027-01-04", lastResult: "Completed", active: true, location: "All wards"},
  {id: "R-04", name: "Ventilator preventive maintenance", type: "PM", department: "Biomedical", assigneeId: "p3", frequency: "MONTHLY", detail: "Monthly · 13th", nextRun: "2026-11-13", lastResult: "Overdue", active: true, location: "ICU · NICU"},
  {id: "R-05", name: "Fire extinguisher inspection", type: "INSPECTION", department: "Maintenance", assigneeId: "p5", frequency: "MONTHLY", detail: "Monthly · last Friday", nextRun: "2026-11-27", lastResult: "Completed", active: true, location: "Campus-wide"},
  {id: "R-06", name: "Server room temperature log", type: "ROUND", department: "IT", assigneeId: "p1", frequency: "DAILY", detail: "Every day · 08:00, 16:00", nextRun: "2026-11-10", lastResult: "Due today", active: true, location: "IT block · Server room"},
  {id: "R-07", name: "Weekly nursing indicator report", type: "REPORT", department: "Nursing", assigneeId: "p2", frequency: "WEEKLY", detail: "Every Monday · 10:00", nextRun: "2026-11-16", lastResult: "Completed", active: true, location: "—"},
  {id: "R-08", name: "Annual lift safety certification", type: "INSPECTION", department: "Maintenance", assigneeId: "p5", frequency: "YEARLY", detail: "Yearly · 1 March", nextRun: "2027-03-01", lastResult: "Completed", active: false, location: "All lifts"},
];

// Hours logged per task for the timesheet week (Mon 9 Nov – Sun 15 Nov 2026), minutes per weekday Mon..Sun.
export const TIMESHEET_WEEK_START = "2026-11-09";
export const TIMESHEET_ROWS = [
  {projectId: "nabh-2027", entries: [
    {label: "General work on project", minutes: [15, 0, 0, 0, 0, 0, 0]},
    {label: "Update patient-safety policy manual", minutes: [0, 120, 45, 0, 0, 0, 0]},
    {label: "Collect infection-control evidence from all wards", minutes: [0, 0, 0, 0, 0, 0, 0]},
  ]},
  {projectId: "it-support", entries: [
    {label: "General work on project", minutes: [0, 0, 0, 0, 0, 0, 0]},
    {label: "EHR login failure — nursing station 3B", minutes: [0, 60, 0, 0, 0, 0, 0]},
    {label: "New hire laptop setup — radiology dept", minutes: [90, 0, 0, 0, 0, 0, 0]},
  ]},
  {projectId: "bme-pm-2026", entries: [
    {label: "Calibrate infusion pumps — Ward 4", minutes: [0, 180, 0, 0, 0, 0, 0]},
  ]},
];

export const MEETINGS = [
  {id: "M-01", title: "Weekly operations review", date: "2026-11-11", time: "10:00 – 11:00", location: "Board room 2", organizerId: "p7", attendeeIds: ["p1", "p2", "p3", "p5", "p7"], projectId: null, actionItems: 3},
  {id: "M-02", title: "NABH readiness — nursing steering group", date: "2026-11-12", time: "14:30 – 15:30", location: "Nursing office", organizerId: "p2", attendeeIds: ["p2", "p7", "p4"], projectId: "nabh-2027", actionItems: 5},
  {id: "M-03", title: "OT HVAC vendor negotiation", date: "2026-11-13", time: "11:00 – 12:00", location: "Accounts conference room", organizerId: "p5", attendeeIds: ["p5", "p6", "p8"], projectId: "ot-hvac", actionItems: 2},
  {id: "M-04", title: "Biomedical PM planning — December", date: "2026-11-16", time: "15:00 – 15:45", location: "Biomedical workshop", organizerId: "p3", attendeeIds: ["p3", "p5"], projectId: "bme-pm-2026", actionItems: 0},
];

export const MEETING_RECAPS = [
  {id: "RC-04", title: "Weekly operations review", date: "2026-11-04", attendeeIds: ["p1", "p2", "p3", "p5", "p7"], connected: "4 tasks", access: "Participants"},
  {id: "RC-03", title: "ICU Wi-Fi coverage review", date: "2026-10-29", attendeeIds: ["p1", "p5"], connected: "2 tasks", access: "Participants"},
  {id: "RC-02", title: "Housekeeping quality drive kick-off", date: "2026-10-01", attendeeIds: ["p4", "p2"], connected: "6 tasks", access: "Department"},
];

export const WEEKLY_PLAN = [
  {day: "Mon", items: ["Review overnight IT tickets", "Ventilator PM hand-over with Biomedical"]},
  {day: "Tue", items: ["Wi-Fi survey — ICU", "Policy manual review with Nursing"]},
  {day: "Wed", items: ["Operations review meeting", "Calibration sign-off"]},
  {day: "Thu", items: ["NABH steering group", "Vendor quotation follow-up"]},
  {day: "Fri", items: ["Weekly report to management", "Close resolved requests"]},
];

// Counts shown in the "Tasks I've assigned" style widgets are derived from TASKS in the views.
export const tasksForProject = (projectId) => TASKS.filter((task) => task.projectId === projectId);
export const tasksForPerson = (personId) => TASKS.filter((task) => task.assigneeId === personId);
