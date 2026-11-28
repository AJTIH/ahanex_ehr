// DESIGN PREVIEW ONLY — static dummy numbers so each role's dashboard can be reviewed.
// Nothing here is real operational data. When this goes live every widget becomes a read-only
// aggregation in a dashboard service, authorized per permission + data scope (own record /
// own department / campus / organization) on the server — hiding a widget is never authorization.
//
// Widget kinds: trend (lines/areas over time), bars (horizontal/vertical/stacked), donut (share),
// meters (progress vs target), table (rows with an optional status badge), feed (event list).
// Colours are theme tokens (--chart-1..5) via the keys: c1..c5.

const days = (n, fn) => Array.from({ length: n }, (_, i) => ({ label: `${i + 1}`, ...fn(i) }));
const MONTHS = ["Jun", "Jul", "Aug", "Sep", "Oct", "Nov"];
const months = (fn) => MONTHS.map((label, i) => ({ label, ...fn(i) }));

// ---------------------------------------------------------------------------------------------
// Employee — "my work, my time, my requests"
// ---------------------------------------------------------------------------------------------
const employee = {
  label: "Employee",
  title: "My workspace",
  subtitle: "Your tasks, attendance, leave and requests",
  kpis: [
    { label: "My open tasks", value: "7", note: "3 due this week", tone: "blue", icon: "tasks" },
    { label: "Leave balance", value: "14.5 d", note: "Casual 6 · Earned 8.5", tone: "green", icon: "leave" },
    { label: "Present this month", value: "19 / 22", note: "2 late marks · 1 half day", tone: "sky", icon: "clock" },
    { label: "My pending requests", value: "3", note: "Leave, OT, regularization", tone: "orange", icon: "approval" },
  ],
  widgets: [
    {
      id: "emp-attendance", kind: "bars", span: 2, title: "Hours worked — last 14 days", description: "Against the 8 h shift",
      layout: "vertical", series: [{ key: "hours", name: "Hours", color: "c1" }],
      data: days(14, (i) => ({ hours: [8.2, 8.0, 7.6, 0, 0, 8.4, 9.1, 8.0, 7.2, 8.3, 0, 0, 8.1, 8.6][i] })),
    },
    {
      id: "emp-leave", kind: "donut", title: "Leave used this year", description: "27 days entitlement",
      data: [{ name: "Casual", value: 6 }, { name: "Earned", value: 4.5 }, { name: "Sick", value: 2 }, { name: "Balance", value: 14.5 }],
    },
    {
      id: "emp-tasks", kind: "table", span: 2, title: "My tasks", description: "Assigned to me, soonest first",
      columns: [{ key: "ref", label: "Ref", mono: true }, { key: "title", label: "Task" }, { key: "due", label: "Due" }, { key: "status", label: "Status", badge: true }],
      rows: [
        { ref: "TSK-0412", title: "Fire extinguisher inspection — Block C", due: "Today", status: "In progress" },
        { ref: "TSK-0398", title: "Update asset register — ward 4", due: "Tomorrow", status: "Open" },
        { ref: "TSK-0377", title: "Submit monthly consumables count", due: "28 Nov", status: "Open" },
        { ref: "TSK-0351", title: "Complete mandatory fire-safety training", due: "3 days ago", status: "Overdue" },
      ],
    },
    {
      id: "emp-requests", kind: "feed", title: "My requests", description: "Latest status",
      items: [
        { title: "Casual leave · 2–3 Dec", meta: "Waiting for Manager", tag: "Pending" },
        { title: "Overtime · 14 Nov, 2 h", meta: "Approved by HOD", tag: "Approved" },
        { title: "Attendance regularization · 9 Nov", meta: "Approved by Manager", tag: "Approved" },
        { title: "ID card reissue", meta: "Returned — add reason", tag: "Returned" },
      ],
    },
    {
      id: "emp-docs", kind: "meters", span: 2, title: "My compliance & documents", description: "Licences, certificates and training",
      items: [
        { label: "Nursing council registration", value: 78, max: 100, note: "Renews 14 Mar 2027" },
        { label: "BLS certification", value: 91, max: 100, note: "Expires in 21 days", tone: "orange" },
        { label: "Annual health check-up", value: 100, max: 100, note: "Done 2 Aug" },
        { label: "Mandatory training (5 modules)", value: 3, max: 5, note: "2 remaining" },
      ],
    },
    {
      id: "emp-notice", kind: "feed", title: "Announcements & holidays", description: "From HR and management",
      items: [
        { title: "Christmas — holiday on 25 Dec", meta: "Holiday calendar", tag: "Holiday" },
        { title: "Biometric re-enrolment week", meta: "Starts 1 Dec", tag: "Notice" },
        { title: "Payslip for Nov available 1 Dec", meta: "HR", tag: "Notice" },
      ],
    },
  ],
};

// ---------------------------------------------------------------------------------------------
// Manager / Supervisor — "my team"
// ---------------------------------------------------------------------------------------------
const manager = {
  label: "Manager",
  title: "My team",
  subtitle: "Team workload, attendance and approvals waiting for you",
  kpis: [
    { label: "Team present today", value: "21 / 26", note: "3 on leave · 2 absent", tone: "green", icon: "users" },
    { label: "Approvals waiting", value: "6", note: "Oldest 2 days", tone: "sky", icon: "approval" },
    { label: "Team open tasks", value: "58", note: "9 overdue", tone: "orange", icon: "alert" },
    { label: "On-time completion", value: "86%", note: "+3 pts vs last month", tone: "blue", icon: "trend" },
  ],
  widgets: [
    {
      id: "mgr-flow", kind: "trend", span: 2, title: "Team task flow", description: "Created vs completed, last 14 days",
      series: [{ key: "created", name: "Created", color: "c1" }, { key: "completed", name: "Completed", color: "c2" }],
      data: days(14, (i) => ({ created: 6 + ((i * 3) % 7), completed: 5 + ((i * 5) % 8) })),
    },
    {
      id: "mgr-attendance", kind: "donut", title: "Today's attendance", description: "26 team members",
      data: [{ name: "Present", value: 21 }, { name: "Leave", value: 3 }, { name: "Absent", value: 2 }],
    },
    {
      id: "mgr-load", kind: "bars", span: 2, title: "Workload per member", description: "Open vs overdue tasks",
      layout: "horizontal", stacked: true,
      series: [{ key: "open", name: "Open", color: "c1" }, { key: "overdue", name: "Overdue", color: "c3" }],
      data: [
        { name: "Anitha", open: 9, overdue: 2 }, { name: "Rahul", open: 8, overdue: 1 }, { name: "Deepa", open: 7, overdue: 3 },
        { name: "Suresh", open: 6, overdue: 0 }, { name: "Meera", open: 5, overdue: 2 }, { name: "Vijay", open: 4, overdue: 1 },
      ],
    },
    {
      id: "mgr-approvals", kind: "table", title: "Waiting for my approval", description: "Oldest first",
      columns: [{ key: "type", label: "Request" }, { key: "by", label: "By" }, { key: "age", label: "Waiting" }],
      rows: [
        { type: "Leave · 3 days", by: "Deepa", age: "2 d" },
        { type: "Overtime · 4 h", by: "Rahul", age: "1 d" },
        { type: "Shift swap", by: "Meera", age: "1 d" },
        { type: "Regularization", by: "Vijay", age: "6 h" },
      ],
    },
    {
      id: "mgr-leave", kind: "feed", span: 2, title: "Who is away this week", description: "Approved leave and holidays",
      items: [
        { title: "Deepa — Earned leave", meta: "27 – 29 Nov", tag: "Leave" },
        { title: "Suresh — Sick leave", meta: "Today", tag: "Leave" },
        { title: "Anitha — Compensatory off", meta: "1 Dec", tag: "Leave" },
      ],
    },
    {
      id: "mgr-late", kind: "bars", title: "Late marks by day", description: "This month",
      layout: "vertical", series: [{ key: "late", name: "Late arrivals", color: "c3" }],
      data: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((label, i) => ({ label, late: [4, 2, 3, 1, 5, 2][i] })),
    },
  ],
};

// ---------------------------------------------------------------------------------------------
// HOD — department performance
// ---------------------------------------------------------------------------------------------
const hod = {
  label: "HOD",
  title: "Department performance",
  subtitle: "Staffing, absenteeism, approvals, compliance and cost for your department",
  kpis: [
    { label: "Headcount vs sanctioned", value: "112 / 120", note: "8 vacancies · 3 offers out", tone: "blue", icon: "users" },
    { label: "Absenteeism", value: "3.8%", note: "Target < 4%", tone: "green", icon: "clock" },
    { label: "Approval turnaround", value: "1.6 d", note: "Target ≤ 2 d", tone: "sky", icon: "approval" },
    { label: "Overtime this month", value: "412 h", note: "+9% vs last month", tone: "orange", icon: "alert" },
  ],
  widgets: [
    {
      id: "hod-absent", kind: "trend", span: 2, title: "Absenteeism & attrition", description: "Percent, last 6 months",
      series: [{ key: "absent", name: "Absenteeism %", color: "c3" }, { key: "attrition", name: "Attrition %", color: "c4" }],
      data: months((i) => ({ absent: [4.6, 4.2, 4.4, 3.9, 4.1, 3.8][i], attrition: [1.9, 1.5, 1.8, 1.2, 1.4, 1.1][i] })),
    },
    {
      id: "hod-skill", kind: "donut", title: "Staff mix", description: "By designation group",
      data: [{ name: "Nurses", value: 64 }, { name: "Technicians", value: 22 }, { name: "Admin", value: 14 }, { name: "Support", value: 12 }],
    },
    {
      id: "hod-shift", kind: "bars", span: 2, title: "Shift coverage this week", description: "Rostered vs required staff",
      layout: "vertical",
      series: [{ key: "rostered", name: "Rostered", color: "c1" }, { key: "required", name: "Required", color: "c5" }],
      data: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((label, i) => ({ label, rostered: [38, 40, 39, 37, 36, 30, 28][i], required: [38, 38, 38, 38, 38, 32, 30][i] })),
    },
    {
      id: "hod-tasks", kind: "meters", title: "Task health", description: "Department tasks",
      items: [
        { label: "Completed on time", value: 82, max: 100, note: "Target 85%" },
        { label: "Overdue", value: 11, max: 100, note: "23 of 211 tasks", tone: "orange" },
        { label: "Reopened", value: 4, max: 100, note: "Quality of closure" },
      ],
    },
    {
      id: "hod-pending", kind: "table", span: 2, title: "Pending decisions", description: "Escalated to HOD",
      columns: [{ key: "type", label: "Request" }, { key: "by", label: "By" }, { key: "age", label: "Waiting" }, { key: "status", label: "Status", badge: true }],
      rows: [
        { type: "New post requisition — ICU nurse", by: "Dr. Thomas", age: "3 d", status: "Open" },
        { type: "Leave > 10 days", by: "Sneha", age: "2 d", status: "Open" },
        { type: "Training sponsorship", by: "Anil", age: "5 d", status: "Overdue" },
      ],
    },
    {
      id: "hod-expiry", kind: "feed", title: "Compliance expiring", description: "Next 60 days",
      items: [
        { title: "BLS certificates (11 staff)", meta: "Within 30 days", tag: "Renewal" },
        { title: "Council registrations (4 staff)", meta: "Within 60 days", tag: "Renewal" },
        { title: "Radiation safety licence", meta: "Within 45 days", tag: "Licence" },
      ],
    },
  ],
};

// ---------------------------------------------------------------------------------------------
// Director / CEO — campus and organization view (HR/compliance now; BIS hospital figures later)
// ---------------------------------------------------------------------------------------------
const director = {
  label: "Director",
  title: "Campus overview",
  subtitle: "Workforce, compliance, approvals and hospital performance across the campus",
  kpis: [
    { label: "Total workforce", value: "1,842", note: "8 organizations · +14 this month", tone: "blue", icon: "users" },
    { label: "Attrition (12 m)", value: "9.4%", note: "Industry benchmark ~12%", tone: "green", icon: "trend" },
    { label: "Payroll cost (Nov)", value: "₹ 6.82 Cr", note: "+2.1% vs Oct", tone: "orange", icon: "money" },
    { label: "Bed occupancy", value: "78%", note: "Target 75–85%", tone: "sky", icon: "bed" },
  ],
  widgets: [
    {
      id: "dir-headcount", kind: "trend", span: 2, title: "Headcount & payroll trend", description: "Last 6 months",
      series: [{ key: "headcount", name: "Headcount", color: "c1" }, { key: "joiners", name: "Joiners", color: "c2" }, { key: "leavers", name: "Leavers", color: "c3" }],
      data: months((i) => ({ headcount: [1768, 1781, 1794, 1810, 1828, 1842][i], joiners: [22, 25, 21, 28, 30, 24][i], leavers: [12, 14, 8, 12, 12, 10][i] })),
    },
    {
      id: "dir-org", kind: "bars", title: "Staff by organization", description: "Headcount",
      layout: "horizontal", series: [{ key: "staff", name: "Staff", color: "c1" }],
      data: [
        { name: "Hospital", staff: 940 }, { name: "Nursing Col.", staff: 310 }, { name: "Medical Col.", staff: 244 },
        { name: "Pharmacy", staff: 118 }, { name: "Para-med", staff: 96 }, { name: "Others", staff: 134 },
      ],
    },
    {
      id: "dir-bis", kind: "trend", span: 2, title: "Hospital activity (BIS)", description: "OP visits and IP admissions per month",
      series: [{ key: "op", name: "OP visits", color: "c1" }, { key: "ip", name: "IP admissions", color: "c4" }],
      data: months((i) => ({ op: [18400, 19100, 18700, 19800, 20300, 21050][i], ip: [1320, 1385, 1342, 1430, 1471, 1519][i] })),
    },
    {
      id: "dir-revenue", kind: "bars", title: "Revenue by service (₹ Cr)", description: "November",
      layout: "vertical", series: [{ key: "rev", name: "Revenue", color: "c2" }],
      data: [{ label: "IP", rev: 9.8 }, { label: "OP", rev: 3.1 }, { label: "Pharm", rev: 4.4 }, { label: "Lab", rev: 2.6 }, { label: "Radio", rev: 2.1 }],
    },
    {
      id: "dir-compliance", kind: "meters", span: 2, title: "Statutory & licence compliance", description: "Valid vs expiring, campus-wide",
      items: [
        { label: "Facility licences valid", value: 41, max: 44, note: "3 expiring in 30 days", tone: "orange" },
        { label: "Staff professional registrations valid", value: 1798, max: 1842, note: "44 renewals due" },
        { label: "Mandatory training completion", value: 1604, max: 1842, note: "87%" },
        { label: "Equipment calibration up to date", value: 536, max: 568, note: "32 overdue", tone: "orange" },
      ],
    },
    {
      id: "dir-bottleneck", kind: "table", title: "Approval bottlenecks", description: "Longest average wait",
      columns: [{ key: "flow", label: "Workflow" }, { key: "age", label: "Avg wait" }, { key: "open", label: "Open" }],
      rows: [
        { flow: "Purchase requisition", age: "4.2 d", open: 31 },
        { flow: "New post requisition", age: "3.5 d", open: 12 },
        { flow: "Leave > 10 days", age: "2.1 d", open: 9 },
        { flow: "Policy document publish", age: "1.8 d", open: 5 },
      ],
    },
  ],
};

// ---------------------------------------------------------------------------------------------
// HR administrator
// ---------------------------------------------------------------------------------------------
const hr = {
  label: "HR admin",
  title: "HR operations",
  subtitle: "Hiring, onboarding, leave, attendance exceptions and statutory renewals",
  kpis: [
    { label: "Open vacancies", value: "27", note: "11 interviews this week", tone: "blue", icon: "users" },
    { label: "Onboarding in progress", value: "18", note: "5 documents missing", tone: "orange", icon: "tasks" },
    { label: "Attendance exceptions", value: "43", note: "Awaiting regularization", tone: "sky", icon: "clock" },
    { label: "Renewals due (30 d)", value: "52", note: "Licences, registrations, contracts", tone: "green", icon: "document" },
  ],
  widgets: [
    {
      id: "hr-pipeline", kind: "bars", span: 2, title: "Recruitment pipeline", description: "Candidates per stage",
      layout: "vertical", series: [{ key: "n", name: "Candidates", color: "c1" }],
      data: [{ label: "Applied", n: 214 }, { label: "Screened", n: 96 }, { label: "Interview", n: 41 }, { label: "Offered", n: 17 }, { label: "Joined", n: 12 }],
    },
    {
      id: "hr-leave", kind: "donut", title: "Leave taken (Nov)", description: "By type, days",
      data: [{ name: "Casual", value: 412 }, { name: "Earned", value: 238 }, { name: "Sick", value: 187 }, { name: "Maternity", value: 96 }, { name: "Other", value: 41 }],
    },
    {
      id: "hr-exc", kind: "trend", span: 2, title: "Attendance exceptions", description: "Missed punches and late marks, last 14 days",
      series: [{ key: "missed", name: "Missed punch", color: "c3" }, { key: "late", name: "Late", color: "c4" }],
      data: days(14, (i) => ({ missed: 5 + ((i * 4) % 9), late: 18 + ((i * 7) % 14) })),
    },
    {
      id: "hr-renew", kind: "table", title: "Next renewals", description: "Soonest first",
      columns: [{ key: "item", label: "Item" }, { key: "due", label: "Due" }, { key: "status", label: "Status", badge: true }],
      rows: [
        { item: "Biomedical waste licence", due: "3 days ago", status: "Overdue" },
        { item: "Fire NOC — Block A", due: "12 Dec", status: "Open" },
        { item: "Contract — security agency", due: "31 Dec", status: "Open" },
        { item: "PF/ESI registration", due: "15 Jan", status: "Open" },
      ],
    },
    {
      id: "hr-events", kind: "feed", span: 2, title: "Upcoming", description: "Joinings, confirmations and exits",
      items: [
        { title: "5 joinings on 1 Dec", meta: "Nursing · 3, Lab · 2", tag: "Joining" },
        { title: "9 probation confirmations due", meta: "Next 15 days", tag: "Confirmation" },
        { title: "4 resignations — last working day in Dec", meta: "Exit clearance pending", tag: "Exit" },
      ],
    },
  ],
};

// ---------------------------------------------------------------------------------------------
// IT / system administrator
// ---------------------------------------------------------------------------------------------
const it = {
  label: "IT admin",
  title: "System & access",
  subtitle: "Accounts, security events, integrations and background jobs",
  kpis: [
    { label: "Active users", value: "1,611", note: "Today 982 signed in", tone: "blue", icon: "users" },
    { label: "Locked accounts", value: "4", note: "3 failed-login lockouts", tone: "orange", icon: "shield" },
    { label: "MFA coverage", value: "97%", note: "Required roles: 100%", tone: "green", icon: "shield" },
    { label: "BIS last sync", value: "12 min ago", note: "No reconcile gaps", tone: "sky", icon: "server" },
  ],
  widgets: [
    {
      id: "it-login", kind: "trend", span: 2, title: "Sign-ins & failures", description: "Last 14 days",
      series: [{ key: "ok", name: "Successful", color: "c2" }, { key: "fail", name: "Failed", color: "c3" }],
      data: days(14, (i) => ({ ok: 820 + ((i * 53) % 190), fail: 12 + ((i * 7) % 19) })),
    },
    {
      id: "it-roles", kind: "donut", title: "Users by role", description: "Active accounts",
      data: [{ name: "Employee", value: 1380 }, { name: "Manager", value: 142 }, { name: "HOD", value: 54 }, { name: "Admin", value: 35 }],
    },
    {
      id: "it-jobs", kind: "table", span: 2, title: "Background jobs", description: "Latest run",
      columns: [{ key: "job", label: "Job" }, { key: "last", label: "Last run" }, { key: "status", label: "Status", badge: true }],
      rows: [
        { job: "BIS extraction — admissions", last: "12 min ago", status: "In progress" },
        { job: "Attendance punch import", last: "5 min ago", status: "In progress" },
        { job: "Document virus scan queue", last: "1 min ago", status: "Open" },
        { job: "Nightly backup", last: "Failed at 02:10", status: "Overdue" },
      ],
    },
    {
      id: "it-audit", kind: "feed", title: "Security & audit", description: "Recent events",
      items: [
        { title: "Role changed: Anil → HOD", meta: "by admin", tag: "Audit" },
        { title: "Sensitive-field access granted", meta: "HR admin · 1 user", tag: "Audit" },
        { title: "5 failed logins from one IP", meta: "Rate-limited", tag: "Security" },
      ],
    },
  ],
};

// ---------------------------------------------------------------------------------------------
// Facilities / maintenance head
// ---------------------------------------------------------------------------------------------
const facilities = {
  label: "Facilities",
  title: "Facilities & assets",
  subtitle: "Preventive maintenance, breakdowns, asset health and service-level performance",
  kpis: [
    { label: "Open work orders", value: "64", note: "11 critical", tone: "orange", icon: "wrench" },
    { label: "PM compliance", value: "92%", note: "Target 95%", tone: "green", icon: "shield" },
    { label: "Avg repair time", value: "5.4 h", note: "SLA 6 h", tone: "blue", icon: "clock" },
    { label: "Assets due service", value: "38", note: "Next 14 days", tone: "sky", icon: "alert" },
  ],
  widgets: [
    {
      id: "fac-wo", kind: "bars", span: 2, title: "Work orders by month", description: "Preventive vs breakdown",
      layout: "vertical", stacked: true,
      series: [{ key: "pm", name: "Preventive", color: "c2" }, { key: "bd", name: "Breakdown", color: "c3" }],
      data: months((i) => ({ pm: [120, 128, 124, 131, 135, 139][i], bd: [44, 39, 47, 36, 33, 31][i] })),
    },
    {
      id: "fac-type", kind: "donut", title: "Open by trade", description: "64 work orders",
      data: [{ name: "Electrical", value: 18 }, { name: "Plumbing", value: 12 }, { name: "HVAC", value: 15 }, { name: "Biomedical", value: 11 }, { name: "Civil", value: 8 }],
    },
    {
      id: "fac-sla", kind: "meters", span: 2, title: "SLA performance", description: "Closed within target",
      items: [
        { label: "Critical (≤ 2 h)", value: 88, max: 100, note: "Target 95%", tone: "orange" },
        { label: "High (≤ 6 h)", value: 93, max: 100, note: "Target 95%" },
        { label: "Normal (≤ 24 h)", value: 97, max: 100, note: "Target 95%" },
      ],
    },
    {
      id: "fac-assets", kind: "table", title: "Assets needing attention", description: "Most urgent",
      columns: [{ key: "asset", label: "Asset" }, { key: "due", label: "Due" }, { key: "status", label: "Status", badge: true }],
      rows: [
        { asset: "Generator #2 — quarterly service", due: "Next week", status: "Open" },
        { asset: "Lift L3 — safety inspection", due: "2 days ago", status: "Overdue" },
        { asset: "Chiller plant calibration", due: "Tomorrow", status: "In progress" },
        { asset: "Fire panel — Block C", due: "Today", status: "In progress" },
      ],
    },
  ],
};

export const ROLE_DASHBOARDS = { employee, manager, hod, director, hr, it, facilities };
export const ROLE_ORDER = ["employee", "manager", "hod", "director", "hr", "it", "facilities"];
