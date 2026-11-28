import { requireUser } from "@/lib/auth";
import { teamAttendanceService } from "@/features/attendance/services/teamAttendanceService";
import { TeamListView } from "@/features/attendance/pages/attendance-team-views";

export const metadata = { title: "Team attendance — Ahanex" };

// HRM -> Attendance -> Team attendance: the people of the departments a head of department heads, and of the departments below them, for a month.
// Who may open it is decided by the service from the head records, never by a role right: a user who heads no department gets 403; a department
// outside what the user heads is "not found" (the page says so and shows the whole team). The view is shared with the HR Attendance report.
const CONFIG = {
  basePath: "/hr/team-attendance",
  title: "Team attendance",
  description: "The attendance of the people in the departments you head and in the departments below them. Open a person to see their month day by day.",
  withOrganizations: false,
  notFoundMessage: "That department is not one you head.",
  getTeam: (actor, query, month) => teamAttendanceService.getTeam(actor, query, month),
  getEmployee: (actor, employmentId, month) => teamAttendanceService.getEmployee(actor, employmentId, month),
};

export default async function TeamAttendancePage({ searchParams }) {
  const actor = await requireUser();
  return <TeamListView actor={actor} query={(await searchParams) ?? {}} config={CONFIG} />;
}

export { CONFIG as TEAM_ATTENDANCE_CONFIG };
