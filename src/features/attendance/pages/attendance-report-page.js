import { requirePagePermission, requireUser } from "@/lib/auth";
import { attendanceReportService } from "@/features/attendance/services/attendanceReportService";
import { TeamListView } from "@/features/attendance/pages/attendance-team-views";
import { AttendanceSheetView } from "@/features/attendance/pages/attendance-sheet-view";

export const metadata = { title: "Attendance report — Ahanex" };

// HRM -> Attendance -> Attendance report: for HR and management, the attendance of any organization, department or child department, for a month.
// Choose an organization, then a department (with or without the departments below it); the list shows each person's month at a glance and a person
// opens to their month day by day. The menu opens with HR.ATTENDREPORT.ACCESS; the service needs HR.ATTENDREPORT.VIEW and limits everything to the
// data scope of that right (campus, organization or department): an organization or department outside it is "not found".
export const ATTENDANCE_REPORT_CONFIG = {
  basePath: "/hr/attendance-report",
  title: "Attendance report",
  description: "The attendance of any organization, department or child department. Choose an organization and a department, then open a person to see their month day by day.",
  withOrganizations: true,
  withSheetSwitch: true, // shows the Summary | Sheet switch above the list
  notFoundMessage: "That organization or department is not available to you.",
  getTeam: (actor, query, month) => attendanceReportService.getReport(actor, query, month),
  getEmployee: (actor, employmentId, month) => attendanceReportService.getEmployee(actor, employmentId, month),
};

export default async function AttendanceReportPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.ATTENDREPORT.ACCESS");
  const query = (await searchParams) ?? {};
  const view = Array.isArray(query.view) ? query.view[0] : query.view;
  if (view === "sheet") return <AttendanceSheetView actor={actor} query={query} basePath={ATTENDANCE_REPORT_CONFIG.basePath} />;
  return <TeamListView actor={actor} query={query} config={ATTENDANCE_REPORT_CONFIG} />;
}
