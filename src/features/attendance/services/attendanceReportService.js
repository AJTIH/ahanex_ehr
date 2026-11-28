import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import * as teamRepository from "@/features/attendance/repositories/teamAttendanceRepository";
import { resolveMonth } from "@/features/attendance/services/attendanceMonthReader";
import { auditService } from "@/services/auditService";
import { arrange, getEmployee, listSheet, listTeam } from "@/features/attendance/services/teamAttendanceCore";

// The Attendance report for HR and management: the attendance of ANY organization, department or child department, chosen from an organization ->
// department picker, as the team list (a month at a glance per person) and, one click away, a person's month day by day (the My attendance sheet).
//
// Authorization: the data right HR.ATTENDREPORT.VIEW with its DATA SCOPE from the role assignment (src/lib/auth/scope.js): campus-wide sees every
// department, an ORGANIZATION scope sees the departments of that organization, a DEPARTMENT scope sees that department and the ones below it. The
// menu right HR.ATTENDREPORT.ACCESS only opens the screen. Everything else is the same server-side limiting as Team attendance (teamAttendanceCore):
// every list and every person is limited in SQL to employments assigned during the month to a visible department, and an id outside the scope answers
// "not found". Read-only; no pay, medical or identity data; people are shown by Emp No only.
const VIEW = "HR.ATTENDREPORT.VIEW";

async function visibleFor(actor) {
  const scope = await requireScope(actor, VIEW); // FORBIDDEN (audited) when the right is held nowhere
  const campusId = Number(actor.activeCampusId);
  const ordered = arrange(await teamRepository.listScopedDepartments(campusId, scope));
  return { campusId, ordered, topIds: new Set(ordered.filter((d) => d.depth === 0).map((d) => d.id)), withOrganizations: true };
}

export const attendanceReportService = {
  // query: { organizationId, departmentId, includeChildren (default true), q, page }; monthText: 'YYYY-MM' (blank = this month).
  async getReport(actor, query = {}, monthText, { nowMs = Date.now() } = {}) {
    resolveMonth(monthText, nowMs); // a bad month is refused before anything is read
    const visible = await visibleFor(actor);
    return listTeam(visible, query, monthText, nowMs);
  },

  // The Attendance sheet (month grid), one screen page. query as getReport.
  async getSheet(actor, query = {}, monthText, { nowMs = Date.now() } = {}) {
    resolveMonth(monthText, nowMs);
    const visible = await visibleFor(actor);
    return listSheet(visible, query, monthText, nowMs);
  },

  // The whole selection for an Excel / PDF file (at most MAX_SHEET_PEOPLE people). The download is audited (month and selection only, no names or values).
  async getSheetForExport(actor, query = {}, monthText, { nowMs = Date.now(), format = null } = {}) {
    resolveMonth(monthText, nowMs);
    const visible = await visibleFor(actor);
    const data = await listSheet(visible, query, monthText, nowMs, { all: true });
    await auditService.recordSafe({
      actorUserId: actor.id,
      campusId: visible.campusId,
      eventType: "ATTENDANCE_SHEET_EXPORTED",
      entityType: "attendance_sheet",
      summary: `Attendance sheet ${data.month} (${format ?? "file"}) for ${data.people.length} employees`,
    });
    return data;
  },

  // One employee's month on the sheet; the employment must be assigned, in the month, to a department the actor's scope covers.
  async getEmployee(actor, employmentId, monthText, { nowMs = Date.now() } = {}) {
    resolveMonth(monthText, nowMs);
    const visible = await visibleFor(actor);
    return getEmployee(visible, employmentId, monthText, nowMs);
  },
};
