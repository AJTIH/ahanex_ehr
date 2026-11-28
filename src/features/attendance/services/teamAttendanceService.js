import "server-only";
import { errors } from "@/lib/errors";
import * as teamRepository from "@/features/attendance/repositories/teamAttendanceRepository";
import { resolveMonth } from "@/features/attendance/services/attendanceMonthReader";
import { arrange, getEmployee, listTeam } from "@/features/attendance/services/teamAttendanceCore";
import { istParts } from "@/features/attendance/rules/month-view";

// Team attendance: a head of department (HOD) sees the attendance of the people in the departments they head and in every department below them.
//
// WHO IS A HOD (owner decision 2026-11-25): recognised automatically from the head records, with no right to assign - a live HEAD row of
// department_approvers, or departments.head_user_id when the department has no live HEAD row, with a HEAD "pointer" row followed one hop
// (teamAttendanceRepository.headedDepartmentIds). Child departments come from departments.parent_department_id (active only, same campus).
//
// Authorization is on the server and per record: every list and every detail is limited, in SQL, to employments assigned during the month to a
// department in that set (teamAttendanceCore). A department id or an employment id from the URL outside the set answers "not found" (nothing can be
// probed); a user who heads nothing is refused (FORBIDDEN). Read-only; no pay, medical or identity data is read; people are shown by Emp No only.
// HR and management use the Attendance report (attendanceReportService), which is a scoped right instead.
const today = (nowMs) => istParts(nowMs).date;

async function visibleFor(actor, nowMs) {
  const campusId = Number(actor.activeCampusId);
  const headed = await teamRepository.headedDepartmentIds(Number(actor.id), campusId, today(nowMs));
  if (headed.length === 0) throw errors.forbidden();
  const tree = await teamRepository.listDepartmentTree(campusId, headed);
  const headedSet = new Set(headed);
  const ordered = arrange(tree, headedSet);
  if (ordered.length === 0) throw errors.forbidden();
  return { campusId, ordered, topIds: headedSet, withOrganizations: false };
}

export const teamAttendanceService = {
  // Whether the actor heads any department today (the menu shows Team attendance only to heads). Never throws for "no".
  async isHead(actor, { nowMs = Date.now() } = {}) {
    if (!actor || actor.activeCampusId == null) return false;
    const ids = await teamRepository.headedDepartmentIds(Number(actor.id), Number(actor.activeCampusId), today(nowMs));
    return ids.length > 0;
  },

  // query: { departmentId, includeChildren (default true), q, page }; monthText: 'YYYY-MM' (blank = this month).
  async getTeam(actor, query = {}, monthText, { nowMs = Date.now() } = {}) {
    resolveMonth(monthText, nowMs); // a bad month is refused before anything is read
    const visible = await visibleFor(actor, nowMs);
    return listTeam(visible, { ...query, organizationId: undefined }, monthText, nowMs);
  },

  // One employee's month on the sheet. The employment must be assigned, during the month, to a department the actor heads or one below it.
  async getEmployee(actor, employmentId, monthText, { nowMs = Date.now() } = {}) {
    resolveMonth(monthText, nowMs);
    const visible = await visibleFor(actor, nowMs);
    return getEmployee(visible, employmentId, monthText, nowMs);
  },
};
