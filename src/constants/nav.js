import {
  LayoutDashboard,
  Settings2,
  ShieldCheck,
  UserCog,
  ListChecks,
  CheckSquare,
  Users,
  Stethoscope,
  Hash,
  Wallet,
  GraduationCap,
  FileText,
  LogOut,
  Ticket,
  ClipboardList,
  Boxes,
  Wrench,
  Network,
  Workflow,
  PenLine,
  ChartColumn,
  TriangleAlert,
  ArrowRightLeft,
  UserCheck,
  Award,
  Building2,
  Building,
  Layers,
  Medal,
  CalendarOff,
  CalendarRange,
  FileQuestion,
  DoorOpen,
  AlertTriangle,
  ClipboardCheck,
  BadgeCheck,
  CalendarDays,
  Landmark,
  LayoutGrid,
  DatabaseZap,
  HardDrive,
  MonitorSmartphone,
  ScrollText,
  FolderTree,
  Split,
  Tags,
  House,
  CircleCheckBig,
  FolderKanban,
  Briefcase,
  Timer,
  Repeat,
  AlarmClock,
  IdCard,
  FolderOpen,
  CalendarClock,
  Coins,
  HandCoins,
  Scale,
  Hourglass,
  FileSpreadsheet,
  CalendarPlus,
  UserPlus,
  CalendarCheck,
  UserRoundCheck,
  UsersRound,
  FileBarChart,
  FingerprintPattern,
  TimerReset,
  Receipt,
  Syringe,
  Pill,
  Truck,
  PackagePlus,
  Warehouse,
  BookText,
  ClipboardPlus,
  Activity,
  FlaskConical,
  Store,
  FileBarChart2,
  BedDouble,
} from "lucide-react";
import {CrmIcon} from "@/components/icons/crm-icon";
import {HrmIcon} from "@/components/icons/hrm-icon";
import {BisIcon} from "@/components/icons/bis-icon";
import {DocIcon} from "@/components/icons/doc-icon";
import {SettingsIcon} from "@/components/icons/settings-icon";
import { TaskIcon } from "@/components/icons/task-icon";
import { HR_MASTERS, HR_MASTER_GROUPS, hrMasterPath } from "@/features/hr-master/constants/hr-masters";

// The HR lookup masters live under Settings → HRM settings, one sidebar group each (HRM · Personal / Education / Employment),
// built from their config.
const HR_MASTER_ICONS = { personal: Users, education: GraduationCap, employment: Briefcase };
const hrMasterGroups = HR_MASTER_GROUPS.map((group) => ({
  section: "hrm",
  label: `HRM · ${group.label}`,
  items: Object.values(HR_MASTERS)
    .filter((master) => master.group === group.key)
    .map((master) => ({ title: master.title, url: hrMasterPath(master), icon: HR_MASTER_ICONS[group.key], access: `${master.permission}.ACCESS` })),
}));

// Single source of truth for the app's navigation — driven by the module picker (/modules), the
// AppSidebar (src/components/layout/app-sidebar.jsx), the /settings menu page and the topbar
// menu search. Edit here, not in the consumers, so they never drift apart.
//
// After login a user lands on /modules and picks one of the modules below; each module then has
// its own landing page and its own sidebar. Only routes that exist are linked in `groups`;
// planned screens from doc/plan/phase-roadmap.md sit in `soon` (rendered disabled).
//
// Menu items carry `access`: the menu's ACCESS permission (src/constants/permission-catalogue.js). A user without it does not
// see the item in the sidebar, the Settings page or the menu search, and its page answers 403.
//
// `permission` is the module-access permission (seeded in database/seed.js). It only decides
// whether the module is offered and its layout opens — every page/service still enforces its own
// permission and data scope (CLAUDE.md rule 3). `prefixes` map a URL back to its module.
// `openToAll: true` opens a module to EVERY signed-in user without a permission (src/lib/auth/module-access.js) - only for a module
// whose pages show the user's own data and check every record on the server.

// An item with `alsoForHeads: true` keeps its role right (HR sees it by that right) and is ALSO shown to heads of department (the Not applied list and the Leave calendar).
// A menu item with `access: HEAD_ACCESS` is not tied to a role right: it is shown to heads of department only. The portal layout asks
// teamAttendanceService.isHead() and adds headMenuUrls() to the user's menu URLs when the answer is yes; the page itself checks again on the server.
export const HEAD_ACCESS = "HEAD_OF_DEPARTMENT";

export const modulesNavItem = {title: "All modules", url: "/modules", icon: LayoutGrid};

export const modules = [
  {
    key: "campus",
    title: "CRM",
    heading: "Ahanex CRM", // shown at the top of the module's sidebar (the picker keeps the short title)
    icon: CrmIcon,
    url: "/campus",
    permission: "CAMPUS.ACCESS",
    // Any permission with one of these prefixes also opens the module (a role with at least one right in it).
    permissionPrefixes: ["CAMPUS."],
    prefixes: ["/campus"],
    landing: {title: "Dashboard", url: "/campus", icon: LayoutDashboard},
    groups: [],
    soon: [
      {title: "Tasks", icon: ListChecks},
      {title: "To-Do", icon: CheckSquare},
      {title: "Documents", icon: FileText},
      {title: "Tickets", icon: Ticket},
      {title: "Requests", icon: ClipboardList},
      {title: "Assets", icon: Boxes},
      {title: "Maintenance", icon: Wrench},
      {title: "Incidents", icon: AlertTriangle},
      {title: "Audits", icon: ClipboardCheck},
      {title: "Licenses", icon: BadgeCheck},
      {title: "Meetings", icon: CalendarDays},
    ],
  },
  {
    key: "hr",
    title: "HRM",
    heading: "Ahanex HRM",
    icon: HrmIcon,
    url: "/hr",
    permission: "HR.ACCESS",
    // Any permission with one of these prefixes also opens the module (a role with at least one right in it).
    permissionPrefixes: ["HR."],
    prefixes: ["/hr"],
    landing: {title: "Profile", url: "/hr", icon: Users},
    groups: [
      {
        label: "Employee record",
        icon: IdCard,
        items: [
          {title: "Employees", url: "/hr/employees", icon: Users, access: "HR.EMPLOYEE.ACCESS"},
          {title: "Change designation", url: "/hr/designation-change", icon: Award, access: "HR.EMPLOYEE.ACCESS"},
          {title: "Wages", url: "/hr/wages", icon: Wallet, access: "HR.WAGE.ACCESS"},
          {title: "Renewal / Confirmation", url: "/hr/renewals", icon: Repeat, access: "HR.RENEWAL.ACCESS"},
          {title: "Probation confirmation", url: "/hr/probation-confirmation", icon: UserCheck, access: "HR.PROBATION.ACCESS"},
          {title: "Profiles to complete", url: "/hr/profiles-to-complete", icon: ListChecks, access: "HR.PROFILE.ACCESS"},
          {title: "Profile verification", url: "/hr/verification", icon: BadgeCheck, access: "HR.VERIFY.ACCESS"},
        ],
      },
      {
        label: "Leave",
        icon: CalendarDays,
        items: [
          {title: "My leave", url: "/hr/leave/my", icon: CalendarPlus, access: "HR.MYLEAVE.ACCESS"},
          {title: "Balances", url: "/hr/leave/balances", icon: Scale, access: "HR.LEAVE.ACCESS"},
          {title: "Applications", url: "/hr/leave/applications", icon: ClipboardList, access: "HR.LEAVE.ACCESS"},
          {title: "Not applied", url: "/hr/leave/unapplied", icon: FileQuestion, access: "HR.LEAVE.ACCESS", alsoForHeads: true},
          {title: "Leave calendar", url: "/hr/leave/calendar", icon: CalendarRange, access: "HR.LEAVE.ACCESS", alsoForHeads: true},
          {title: "Process credits", url: "/hr/leave/process", icon: CalendarClock, access: "HR.LEAVE.ACCESS"},
          {title: "Awaiting HR", url: "/hr/leave/awaiting", icon: Hourglass, access: "HR.LEAVE.ACCESS"},
          {title: "Opening balances", url: "/hr/leave/opening", icon: FileSpreadsheet, access: "HR.LEAVE.ACCESS"},
        ],
      },
      {
        label: "Attendance",
        icon: CalendarCheck,
        items: [
          {title: "My attendance", url: "/hr/attendance", icon: UserRoundCheck, access: "HR.MYATTEND.ACCESS"},
          {title: "My requests", url: "/hr/attendance/requests", icon: ListChecks, access: "HR.MYATTEND.ACCESS"},
          {title: "Duty roster", url: "/hr/roster", icon: CalendarCheck, access: "HR.ROSTER.ACCESS"},
          {title: "Team attendance", url: "/hr/team-attendance", icon: UsersRound, access: HEAD_ACCESS},
          {title: "Attendance report", url: "/hr/attendance-report", icon: FileBarChart, access: "HR.ATTENDREPORT.ACCESS"},
        ],
      },
      {
        label: "Payroll",
        icon: Wallet,
        items: [
          {title: "Payroll generation", url: "/hr/payroll", icon: Wallet, access: "HR.PAYROLL.ACCESS"},
        ],
      },
    ],
    soon: [
      {title: "Recruitment", icon: ClipboardList},
      {title: "Attendance & Leave", icon: CalendarDays},
      {title: "Training", icon: GraduationCap},
    ],
  },
  {
    key: "bis",
    title: "BIS",
    heading: "Ahanex BIS",
    icon: BisIcon,
    url: "/bis",
    permission: "BIS.ACCESS",
    // Any permission with one of these prefixes also opens the module (a role with at least one right in it).
    permissionPrefixes: ["BIS."],
    prefixes: ["/bis"],
    landing: {title: "BIS & Reports", url: "/bis", icon: BisIcon},
    groups: [],
    soon: [
      {title: "Dashboards", icon: LayoutDashboard},
    ],
  },
  {
    key: "task",
    title: "Task",
    heading: "Ahanex Task",
    icon: TaskIcon,
    // This artwork is wide and thin, so it is drawn larger than the other module icons (picker card / sidebar tile).
    pickerIconClass: "size-11",
    headerIconClass: "size-4",
    url: "/task",
    permission: "TASK.ACCESS",
    // Any permission with one of these prefixes also opens the module (a role with at least one right in it).
    permissionPrefixes: ["TASK."],
    prefixes: ["/task"],
    landing: {title: "Home", url: "/task", icon: House},
    // Design phase: the screens are built on sample data. Item-level `access` rights arrive with the task engine.
    groups: [
      {
        label: "Work",
        icon: FolderKanban,
        items: [
          {title: "My tasks", url: "/task/my-tasks", icon: CircleCheckBig},
          {title: "Projects", url: "/task/projects", icon: FolderKanban},
          {title: "Portfolios", url: "/task/portfolios", icon: Briefcase},
          {title: "Timesheets", url: "/task/timesheets", icon: Timer},
        ],
      },
      {
        label: "Planning",
        icon: CalendarClock,
        items: [
          {title: "Recurring jobs", url: "/task/schedules", icon: Repeat},
          {title: "Meetings", url: "/task/meetings", icon: CalendarDays},
        ],
      },
    ],
    soon: [],
  },
  {
    key: "doc",
    title: "Doc",
    heading: "Ahanex Doc",
    icon: DocIcon,
    url: "/doc",
    permission: "DOC.ACCESS",
    // Any permission with one of these prefixes also opens the module (a role with at least one right in it).
    permissionPrefixes: ["DOC."],
    prefixes: ["/doc"],
    landing: {title: "Doc", url: "/doc", icon: FileText},
    groups: [
      {
        label: "Documents",
        icon: FolderOpen,
        items: [
          {title: "Documents", url: "/doc/documents", icon: FileText, access: "DOC.DOCUMENT.ACCESS"},
          {title: "Document rights", url: "/doc/access", icon: ShieldCheck, access: "DOC.RIGHTS.ACCESS"},
        ],
      },
      {
        label: "Reports",
        icon: FileBarChart2,
        items: [
          {title: "Dashboard", url: "/clinic/reports", icon: LayoutDashboard, access: "RPT.ACCESS"},
          {title: "Daily collection", url: "/clinic/reports/collection", icon: FileBarChart2, access: "RPT.ACCESS"},
          {title: "Doctor-wise visits", url: "/clinic/reports/doctors", icon: FileBarChart2, access: "RPT.ACCESS"},
          {title: "Procedure billing", url: "/clinic/reports/procedures", icon: FileBarChart2, access: "RPT.ACCESS"},
          {title: "Pharmacy sales", url: "/clinic/reports/pharmacy", icon: FileBarChart2, access: "RPT.ACCESS"},
          {title: "Outstanding balances", url: "/clinic/reports/outstanding", icon: FileBarChart2, access: "RPT.ACCESS"},
          {title: "Stock valuation", url: "/clinic/reports/stock-value", icon: FileBarChart2, access: "RPT.ACCESS"},
        ],
      },
      {
        label: "Masters",
        icon: Tags,
        items: [
          {title: "Categories", url: "/doc/categories", icon: FolderTree, access: "DOC.CATEGORY.ACCESS"},
          {title: "Trusts and companies", url: "/doc/masters/legal-entities", icon: Landmark, access: "DOC.ENTITY.ACCESS"},
          {title: "Streams", url: "/doc/masters/streams", icon: Split, access: "DOC.STREAM.ACCESS"},
          {title: "Groups", url: "/doc/masters/groups", icon: Tags, access: "DOC.GROUP.ACCESS"},
        ],
      },
    ],
    soon: [
      {title: "Retention", icon: ClipboardCheck},
    ],
  },
  {
    key: "clinic",
    title: "Clinic",
    heading: "Ahanex Clinic",
    icon: Stethoscope,
    url: "/clinic",
    permission: "CLINIC.ACCESS",
    // Any permission with one of these prefixes also opens the module (a role with at least one right in it).
    permissionPrefixes: ["CLINIC.", "PATIENT.", "VISIT.", "BILL.", "INV.", "OPD.", "PHARM.", "RPT."],
    prefixes: ["/clinic"],
    landing: {title: "Clinic", url: "/clinic", icon: Stethoscope},
    groups: [
      {
        label: "Patients",
        icon: Users,
        items: [
          {title: "Appointments", url: "/clinic/appointments", icon: CalendarDays, access: "VISIT.NEW.ACCESS"},
          {title: "New registration", url: "/clinic/registration", icon: UserPlus, access: "PATIENT.REGISTER.ACCESS"},
          {title: "Visit registration", url: "/clinic/visits/new", icon: CalendarPlus, access: "VISIT.NEW.ACCESS"},
        ],
      },
      {
        label: "Emr",
        icon: ClipboardPlus,
        items: [
          {title: "Initial assessment", url: "/clinic/assessments", icon: Activity, access: "OPD.ASSESS.ACCESS"},
          {title: "Consultations", url: "/clinic/consultations", icon: ClipboardPlus, access: "OPD.QUEUE.ACCESS"},
          {title: "Patient file", url: "/clinic/patients", icon: Users, access: "PATIENT.ACCESS"},
        ],
      },
      {
        label: "Billing",
        icon: Receipt,
        items: [
          {title: "Procedure billing", url: "/clinic/billing", icon: Receipt, access: "BILL.ACCESS"},
        ],
      },
      {
        label: "Pharmacy",
        icon: Store,
        items: [
          {title: "Pharmacy sales", url: "/clinic/pharmacy/sales", icon: Store, access: "PHARM.ACCESS"},
        ],
      },
      {
        label: "Inventory",
        icon: Warehouse,
        items: [
          {title: "Stock", url: "/clinic/inventory/stock", icon: Warehouse, access: "INV.STOCK.ACCESS"},
          {title: "Purchase receipts", url: "/clinic/inventory/receipts", icon: PackagePlus, access: "INV.RECEIPT.ACCESS"},
          {title: "Department stock", url: "/clinic/inventory/department-stock", icon: Warehouse, access: "INV.DEPTSTOCK.ACCESS"},
          {title: "Stock ledger", url: "/clinic/inventory/ledger", icon: BookText, access: "INV.STOCK.ACCESS"},
        ],
      },
      {
        label: "Masters",
        icon: Tags,
        items: [
          {title: "Patient categories", url: "/clinic/masters/patient-categories", icon: Tags, access: "CLINIC.CATEGORY.ACCESS"},
          {title: "Relationships", url: "/clinic/masters/relationships", icon: Split, access: "CLINIC.RELATION.ACCESS"},
          {title: "Specialities", url: "/clinic/masters/specialities", icon: Network, access: "CLINIC.SPECIALITY.ACCESS"},
          {title: "Specializations", url: "/clinic/masters/specializations", icon: Award, access: "CLINIC.SPECIALIZATION.ACCESS"},
          {title: "Doctors", url: "/clinic/masters/doctors", icon: Stethoscope, access: "CLINIC.DOCTOR.ACCESS"},
          {title: "Consultation fees", url: "/clinic/masters/fees", icon: Coins, access: "CLINIC.FEE.ACCESS"},
          {title: "Procedure groups", url: "/clinic/masters/procedure-groups", icon: Layers, access: "CLINIC.PROCGROUP.ACCESS"},
          {title: "Procedure categories", url: "/clinic/masters/procedure-categories", icon: Split, access: "CLINIC.PROCCAT.ACCESS"},
          {title: "Procedures", url: "/clinic/masters/procedures", icon: Syringe, access: "CLINIC.PROCEDURE.ACCESS"},
          {title: "Item categories", url: "/clinic/masters/item-categories", icon: Tags, access: "INV.CATEGORY.ACCESS"},
          {title: "Dosages", url: "/clinic/masters/dosages", icon: Pill, access: "CLINIC.DOSAGE.ACCESS"},
          {title: "Frequencies", url: "/clinic/masters/frequencies", icon: Split, access: "CLINIC.FREQUENCY.ACCESS"},
          {title: "Items", url: "/clinic/masters/items", icon: Pill, access: "INV.ITEM.ACCESS"},
          {title: "Suppliers", url: "/clinic/masters/suppliers", icon: Truck, access: "INV.SUPPLIER.ACCESS"},
          {title: "Consultation settings", url: "/clinic/masters/consultation", icon: CalendarClock, access: "CLINIC.CONSULT.ACCESS"},
          {title: "Numbering", url: "/clinic/masters/numbering", icon: Hash, access: "CLINIC.NUMBERING.ACCESS"},
        ],
      },
    ],
    soon: [
      {title: "OP visits", icon: CalendarDays},
      {title: "Reports", icon: FileText},
    ],
  },
  {
    key: "ip",
    title: "IP",
    heading: "Ahanex IP",
    icon: BedDouble,
    url: "/ip",
    permission: "IP.ACCESS",
    // Any permission with one of these prefixes also opens the module (a role with at least one right in it).
    permissionPrefixes: ["IP."],
    prefixes: ["/ip"],
    landing: {title: "IP", url: "/ip", icon: BedDouble},
    groups: [
      {
        label: "Inpatients",
        icon: ClipboardList,
        items: [{title: "Inpatient list", url: "/ip/inpatients", icon: ClipboardList, access: "IP.INPATIENT.ACCESS"}],
      },
      {
        label: "Admission",
        icon: BedDouble,
        items: [
          {title: "Admission requests", url: "/ip/requests", icon: ClipboardList, access: "IP.REQUEST.ACCESS"},
          {title: "Admissions", url: "/ip/admissions", icon: BedDouble, access: "IP.ADMISSION.ACCESS"},
        ],
      },
      {
        label: "Beds",
        icon: BedDouble,
        items: [
          {title: "Bed board", url: "/ip/beds", icon: LayoutDashboard, access: "IP.BED.ACCESS"},
        ],
      },
      {
        label: "Daily Service Entry",
        icon: ClipboardList,
        items: [
          {title: "Service entry", url: "/ip/services", icon: ClipboardList, access: "IP.SERVICE.ACCESS"},
          {title: "Visit entry", url: "/ip/visits", icon: Stethoscope, access: "IP.VISIT.ACCESS"},
          {title: "Investigation order", url: "/ip/investigations", icon: FlaskConical, access: "IP.INVEST.ACCESS"},
          {title: "Medicine order", url: "/ip/medicines", icon: Pill, access: "IP.MEDICINE.ACCESS"},
          {title: "Room rent", url: "/ip/room-rent", icon: Wallet, access: "IP.ROOMRENT.ACCESS"},
        ],
      },
      {
        label: "Billing",
        icon: Receipt,
        items: [
          {title: "IP advance", url: "/ip/advances", icon: HandCoins, access: "IP.ADVANCE.ACCESS"},
          {title: "Part bill", url: "/ip/part-bill", icon: Receipt, access: "IP.PARTBILL.ACCESS"},
          {title: "IP billing", url: "/ip/billing", icon: Receipt, access: "IP.BILL.ACCESS"},
          {title: "Discharge entry", url: "/ip/discharges", icon: LogOut, access: "IP.DISCHARGE.ACCESS"},
          {title: "Discharge billing", url: "/ip/discharge-billing", icon: Receipt, access: "IP.DISCHARGEBILL.ACCESS"},
        ],
      },
      {
        label: "Reports",
        icon: FileBarChart2,
        items: [{title: "IP reports", url: "/ip/reports", icon: FileBarChart2, access: "IP.REPORT.ACCESS"}],
      },
    ],
    // Daily Service Entry and Billing screens that are asked for but not built yet (no page, no rules in the docs).
    soon: [
      {title: "Room shift", icon: ArrowRightLeft},
      {title: "Doctor change", icon: Stethoscope},
      {title: "Refund requisition", icon: HandCoins},
      {title: "IP receipt collection", icon: HandCoins},
    ],
  },
  {
    key: "settings",
    title: "Settings",
    icon: SettingsIcon,
    url: "/settings",
    permission: "SETTINGS.ACCESS",
    // Any permission with one of these prefixes also opens the module (a role with at least one right in it).
    permissionPrefixes: ["USER.","ROLE.","AUDIT.","SESSION.","REVIEW.","SETTINGS.","FILE.","SECURITY.","DEPARTMENT.","DEPARTMENT_APPROVER.","APPROVAL_WORKFLOW.","APPROVAL_REASSIGN.","APPROVAL_EXECUTION.","APPROVAL_SIGNATURE.","APPROVAL_DASHBOARD.","DESIGNATION.","ORGANIZATION.","CAMPUS_PROFILE.","BUILDING.","FLOOR.","ROOM.","HR.CATEGORY.","HR.EARNTYPE.","HR.PAYHEAD.","HR.SENIORITY.","HR.LEAVETYPE.","HR.SHIFT.","HR.HOLIDAY.","HR.POLICY.","HR.COMPLETION.","HR.PUNCHSYNC.","HR.ATTENDRULE.", "IP.BED.", "IP.RENTTARIFF.", "IP.STATION.", "IP.ROOMTYPE.", ...Object.values(HR_MASTERS).map((master) => `${master.permission}.`)],
    prefixes: ["/settings", "/users", "/roles", "/departments", "/department-approvers", "/approval-workflows", "/approval-reassignments", "/approval-executions", "/approval-signatures", "/approval-dashboard", "/approval-delegations", "/designations", "/organizations", "/campus-details", "/buildings", "/floors", "/rooms"],
    // The Settings sidebar is only these three buttons (no sub menu); each opens a page that lists that section's groups
    // (every group below carries `section`). Common settings is /settings itself.
    sections: [
      {key: "common", title: "Common settings", url: "/settings", icon: Settings2},
      {key: "hrm", title: "HRM settings", url: "/settings/hrm", icon: HrmIcon},
      {key: "ip", title: "IP settings", url: "/settings/ip", icon: BedDouble},
      {key: "bis", title: "BIS settings", url: "/settings/bis", icon: BisIcon},
    ],
    landing: {title: "Settings", url: "/settings", icon: Settings2},
    groups: [
      {
        section: "common",
        label: "Security",
        items: [
          {title: "Users", url: "/users", icon: UserCog, access: "USER.ACCESS"},
          {title: "Roles", url: "/roles", icon: ShieldCheck, access: "ROLE.ACCESS"},
          {title: "Active sessions", url: "/settings/sessions", icon: MonitorSmartphone, access: "SESSION.ACCESS"},
          {title: "Audit trail", url: "/settings/audit", icon: ScrollText, access: "AUDIT.ACCESS"},
          {title: "Access review", url: "/settings/access-review", icon: ClipboardCheck, access: "REVIEW.ACCESS"},
        ],
      },
      {
        section: "common",
        label: "Organisation",
        items: [
          {title: "Campus", url: "/campus-details", icon: Landmark, access: "CAMPUS_PROFILE.ACCESS"},
          {title: "Organizations", url: "/organizations", icon: Building2, access: "ORGANIZATION.ACCESS"},
          {title: "Buildings", url: "/buildings", icon: Building, access: "BUILDING.ACCESS"},
          {title: "Floors", url: "/floors", icon: Layers, access: "FLOOR.ACCESS"},
          {title: "Rooms", url: "/rooms", icon: DoorOpen, access: "ROOM.ACCESS"},
          {title: "Departments", url: "/departments", icon: Network, access: "DEPARTMENT.ACCESS"},
          {title: "Designations", url: "/designations", icon: Award, access: "DESIGNATION.ACCESS"},
        ],
      },
      {
        section: "common",
        label: "Approvals",
        items: [
          {title: "Heads and incharges", url: "/department-approvers", icon: UserCheck, access: "DEPARTMENT_APPROVER.ACCESS"},
          {title: "Approval workflows", url: "/approval-workflows", icon: Workflow, access: "APPROVAL_WORKFLOW.ACCESS"},
          {title: "Approvals needing an approver", url: "/approval-reassignments", icon: ArrowRightLeft, access: "APPROVAL_REASSIGN.ACCESS"},
          {title: "Approval failures", url: "/approval-executions", icon: TriangleAlert, access: "APPROVAL_EXECUTION.ACCESS"},
          {title: "Approval dashboard", url: "/approval-dashboard", icon: ChartColumn, access: "APPROVAL_DASHBOARD.ACCESS"},
          {title: "Approval signatures", url: "/approval-signatures", icon: PenLine, access: "APPROVAL_SIGNATURE.ACCESS"},
        ],
      },
      {
        section: "hrm",
        label: "HRM settings",
        items: [
          {title: "Employment categories", url: "/settings/hrm/categories", icon: BadgeCheck, access: "HR.CATEGORY.ACCESS"},
          {title: "Earn types", url: "/settings/hrm/earn-types", icon: Coins, access: "HR.EARNTYPE.ACCESS"},
          {title: "Pay heads", url: "/settings/hrm/pay-heads", icon: HandCoins, access: "HR.PAYHEAD.ACCESS"},
          {title: "Seniority levels", url: "/settings/hrm/seniority", icon: Medal, access: "HR.SENIORITY.ACCESS"},
          {title: "Leave types", url: "/settings/hrm/leave-types", icon: CalendarOff, access: "HR.LEAVETYPE.ACCESS"},
          {title: "Leave by category", url: "/settings/hrm/leave-by-category", icon: LayoutGrid, access: "HR.LEAVETYPE.ACCESS"},
          {title: "Shifts", url: "/settings/hrm/shifts", icon: AlarmClock, access: "HR.SHIFT.ACCESS"},
          {title: "Holidays", url: "/settings/hrm/holidays", icon: CalendarDays, access: "HR.HOLIDAY.ACCESS"},
          {title: "Policy settings", url: "/settings/hrm/policy", icon: ClipboardCheck, access: "HR.POLICY.ACCESS"},
          {title: "Leave credit policy", url: "/settings/hrm/leave-policy", icon: CalendarClock, access: "HR.POLICY.ACCESS"},
          {title: "Punch sync", url: "/settings/hrm/punch-sync", icon: FingerprintPattern, access: "HR.PUNCHSYNC.ACCESS"},
          {title: "Attendance rules", url: "/settings/hrm/attendance-rules", icon: TimerReset, access: "HR.ATTENDRULE.ACCESS"},
          {title: "Profile completion", url: "/settings/hrm/completion", icon: ListChecks, access: "HR.COMPLETION.ACCESS"},
        ],
      },
      ...hrMasterGroups,
      {
        section: "ip",
        label: "IP settings",
        items: [
          {title: "Bed setup", url: "/settings/ip/beds", icon: Wrench, access: "IP.BED.ACCESS"},
          {title: "Room types", url: "/settings/ip/room-types", icon: BedDouble, access: "IP.ROOMTYPE.ACCESS"},
          {title: "Visit categories", url: "/settings/ip/visit-categories", icon: Stethoscope, access: "IP.VISITCAT.MANAGE"},
          {title: "Room tariff", url: "/settings/ip/room-tariff", icon: Coins, access: "IP.RENTTARIFF.ACCESS"},
          {title: "Billing policy", url: "/settings/ip/billing-policy", icon: Settings2, access: "IP.RENTTARIFF.ACCESS"},
          {title: "Nursing stations", url: "/settings/ip/stations", icon: Building2, access: "IP.STATION.ACCESS"},
        ],
      },
      {
        section: "bis",
        label: "BIS settings",
        items: [
          {title: "BIS data fetch", url: "/settings/bis-fetch", icon: DatabaseZap, access: "BIS.FETCH.ACCESS"},
        ],
      },
      {
        section: "common",
        label: "Integrations",
        items: [
          {title: "File storage", url: "/settings/file-storage", icon: HardDrive, access: "FILE.ACCESS"},
          {title: "Security", url: "/settings/security", icon: ShieldCheck, access: "SECURITY.ACCESS"},
        ],
      },
    ],
    soon: [],
  },
];

// Which Settings section (common / hrm / bis) a URL belongs to: the section whose page or menu item it is, else common.
export function settingsSectionForPath(pathname) {
  const settings = modules.find((m) => m.key === "settings");
  const inside = (url) => pathname === url || pathname.startsWith(`${url}/`);
  const own = settings.sections.find((section) => section.key !== "common" && inside(section.url));
  if (own) return own.key;
  const owner = settings.groups.find((group) => group.items.some((item) => inside(item.url)));
  return owner?.section ?? "common";
}

export function getModule(key) {
  return modules.find((m) => m.key === key) ?? null;
}

// Which module a URL belongs to — null for pages outside any module (e.g. /modules itself).
// Every module carries the same approvals centre at <module>/approvals (the hub keeps /approvals), so the sidebar and the topbar icon keep
// the user inside the module they are working in. It is not a menu item with an ACCESS right: it only shows the user's own approvals.
export function approvalsPathFor(module) {
  if (!module) return "/approvals";
  return `${module.key === "settings" ? "/settings" : module.url}/approvals`;
}

export function moduleForPath(pathname) {
  return modules.find((m) => m.prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`))) ?? null;
}

// Flattened, searchable view of every built nav destination — what the topbar menu search
// filters over. `group` is the owning module's title.
export const searchableNavItems = modules.flatMap((m) => [
  {title: m.landing.title, url: m.landing.url, icon: m.landing.icon, moduleKey: m.key, group: m.title},
  ...m.groups.flatMap((g) => g.items.map((item) => ({...item, moduleKey: m.key, group: m.title}))),
]);

// The URLs of the menu items that only heads of department see (see HEAD_ACCESS).
export function headMenuUrls() {
  const urls = [];
  for (const mod of modules) for (const group of mod.groups ?? []) for (const item of group.items) if (item.access === HEAD_ACCESS || item.alsoForHeads) urls.push(item.url);
  return urls;
}
