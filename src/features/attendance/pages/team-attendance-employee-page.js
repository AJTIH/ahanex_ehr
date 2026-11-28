import { requireUser } from "@/lib/auth";
import { TeamEmployeeView } from "@/features/attendance/pages/attendance-team-views";
import { TEAM_ATTENDANCE_CONFIG } from "@/features/attendance/pages/team-attendance-page";

export const metadata = { title: "Team attendance — Ahanex" };

// HRM -> Attendance -> Team attendance -> one person: that employee's month on the same sheet as My attendance. The employment id in the address is
// checked by the service against the departments the user heads (and the ones below them): anything else is "not found", so changing the number
// shows nothing. The filters of the list ride along so Back returns to the same list.
export default async function TeamAttendanceEmployeePage({ params, searchParams }) {
  const actor = await requireUser();
  const { employmentId } = await params;
  return <TeamEmployeeView actor={actor} employmentId={employmentId} query={(await searchParams) ?? {}} config={TEAM_ATTENDANCE_CONFIG} />;
}
