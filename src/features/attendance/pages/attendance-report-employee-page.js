import { requirePagePermission, requireUser } from "@/lib/auth";
import { TeamEmployeeView } from "@/features/attendance/pages/attendance-team-views";
import { ATTENDANCE_REPORT_CONFIG } from "@/features/attendance/pages/attendance-report-page";

export const metadata = { title: "Attendance report — Ahanex" };

// HRM -> Attendance -> Attendance report -> one person: that employee's month on the same sheet as My attendance. The employment id in the address is
// checked by the service against the data scope of HR.ATTENDREPORT.VIEW: anything outside it is "not found". The list's filters ride along for Back.
export default async function AttendanceReportEmployeePage({ params, searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.ATTENDREPORT.ACCESS");
  const { employmentId } = await params;
  return <TeamEmployeeView actor={actor} employmentId={employmentId} query={(await searchParams) ?? {}} config={ATTENDANCE_REPORT_CONFIG} />;
}
