// DESIGN PREVIEW ONLY — static numbers so the dashboard layout can be reviewed. Nothing here is
// real operational data; replace with dashboard services (read-only aggregation over other
// domains' services) once the task / ticket / HR engines exist.

export const SAMPLE_FIGURES = [
  { label: "Open tasks", value: "128", note: "18 due today", tone: "blue", icon: "tasks" },
  { label: "Overdue tasks", value: "9", note: "Across 4 departments", tone: "orange", icon: "alert" },
  { label: "Pending approvals", value: "14", note: "Awaiting action", tone: "sky", icon: "approval" },
  { label: "Documents expiring", value: "6", note: "Next 30 days", tone: "green", icon: "document" },
];

export const SAMPLE_DAILY_FLOW = Array.from({ length: 14 }, (_, i) => ({
  label: `${i + 1}`,
  created: 14 + ((i * 7) % 11),
  completed: 11 + ((i * 5) % 13),
}));

export const SAMPLE_TASKS_BY_DEPARTMENT = [
  { name: "Nursing", count: 34 },
  { name: "Facilities", count: 27 },
  { name: "HR", count: 19 },
  { name: "Pharmacy", count: 16 },
  { name: "IT", count: 12 },
  { name: "Housekeeping", count: 9 },
];

export const SAMPLE_RECENT_TASKS = [
  { ref: "TSK-0412", title: "Fire extinguisher inspection — Block C", due: "Today", status: "In progress" },
  { ref: "TSK-0411", title: "Onboarding checklist — new ward nurse", due: "Tomorrow", status: "Open" },
  { ref: "TSK-0409", title: "Renew biomedical waste licence", due: "3 days ago", status: "Overdue" },
  { ref: "TSK-0407", title: "Quarterly generator service", due: "Next week", status: "Open" },
];
