import "server-only";
import { requirePermission } from "@/lib/auth/authorization";
import * as employmentRepository from "@/features/employee/repositories/employmentRepository";
import * as myAttendanceRepository from "@/features/attendance/repositories/myAttendanceRepository";
import { monthNavigation, readEmployeeMonth, resolveMonth } from "@/features/attendance/services/attendanceMonthReader";

// What an employee sees of their OWN attendance for one month. Nothing is stored: the day statuses are worked out when the page opens, by the same
// engine that produces the worked examples of the Attendance rules master (attendanceMonthReader).
//
// Own record only. The employment comes from the signed-in login's linked person (actor.personId); no employment id, Emp No or person id is read from
// the request, so there is no id to change in a URL. The right HR.MYATTEND.ACCESS opens the screen and nothing else. A draft roster, a punch that could
// not be matched or whose clock was wrong, and a device switched off for attendance never reach the engine (repositories).
export const myAttendanceService = {
  // monthText: 'YYYY-MM', blank = the current India month. The second argument is for tests (the clock).
  async getMonth(actor, monthText, { nowMs = Date.now() } = {}) {
    await requirePermission(actor, "HR.MYATTEND.ACCESS");
    const { bounds, current } = resolveMonth(monthText, nowMs);

    if (actor.personId === null || actor.personId === undefined) return { state: "NOT_LINKED", month: bounds.month };
    const latest = await employmentRepository.findLatestEmployment(actor.personId);
    if (!latest) return { state: "NO_EMPLOYMENT", month: bounds.month };
    const header = await myAttendanceRepository.getEmploymentHeader(Number(latest.id));
    if (!header || header.campusId !== Number(actor.activeCampusId)) return { state: "NO_EMPLOYMENT", month: bounds.month };

    const month = await readEmployeeMonth({ campusId: Number(actor.activeCampusId), header, bounds, nowMs });
    return {
      state: "OK",
      month: bounds.month,
      current,
      employee: { empNo: header.empNo, fullName: header.fullName },
      ...monthNavigation(bounds.month, current, header.startedOn.slice(0, 7)),
      ...month,
    };
  },
};
