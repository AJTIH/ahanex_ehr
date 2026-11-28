import "server-only";
import { errors } from "@/lib/errors";
import * as teamRepository from "@/features/attendance/repositories/teamAttendanceRepository";
import { currentMonthOf, istParts } from "@/features/attendance/rules/month-view";
import { monthNavigation, readTeamDayRows, resolveMonth } from "@/features/attendance/services/attendanceMonthReader";
import { organizationsOf, selectDepartments } from "@/features/attendance/services/teamAttendanceCore";
import { hrPolicyService } from "@/features/hr-policy/services/hrPolicyService";
import * as repo from "@/features/leave-application/repositories/leaveApplicationRepository";
import { leaveFollowUpAccess } from "@/features/leave-application/services/leaveFollowUpAccess";
import { applicationLabel } from "@/features/leave-application/services/leaveApplicationService";

// The "Not applied" list of the leave follow-up (release LR4), for heads of department and HR: the days when an employee was absent (A, or UA once the time to put
// it right has passed) with NO leave and no application waiting - the list HR sends the heads every morning under the policy - and the applications still waiting
// for approval in the same departments. It is read the way the attendance sheets are (one month reader, one read per page of people), so a day can never read
// differently here and on the sheet. Nothing is stored, nothing is written.
//
// Who sees which departments: leaveFollowUpAccess (HR by the scope of HR.LEAVE.VIEW, heads by the head records); every list is limited in SQL to those departments
// and a department outside them answers "not found". The month is this month or last month only. People are shown by Emp No; no pay, medical or identity data.
const PAGE_SIZE = 20;
const WAITING_MAX = 50;
const ALL = Object.freeze({ all: true, organizationIds: [], departmentIds: [], self: false });

// A day to list: absent (A / UA) with no approved leave and no application waiting. A missed punch that is only flagged ("MP") is not an absence and is left out.
const isUnapplied = (row) => (row.statusCode === "A" || row.statusCode === "UA") && row.leave == null && !row.waitingLeave;
const punchText = (punches) => (punches.length === 0 ? "No punch" : punches.length === 1 ? `One punch at ${punches[0].timeText}` : `${punches.length} punches`);

export const leaveFollowUpService = {
  // query: { organizationId, departmentId, includeChildren (default true), q, page }; monthText: 'YYYY-MM' (blank = this month; only this month and last month).
  // -> { state, mode ('HR' | 'HEAD'), today, month, current, previousMonth, nextMonth, canGoBack, canGoForward, organizations, departments, selected, people, waiting, page }
  //    people: [{ employmentId, empNo, fullName, departmentName, days: [{ date, statusCode, statusLabel, punchText }] }] (only people with at least one such day)
  //    waiting: { items: [{ id, applicationNo, requestId, empNo, fullName, departmentName, from, to, leaveDays, waiting, overdue }], total } (at most 50)
  async getUnapplied(actor, query = {}, monthText, { nowMs = Date.now() } = {}) {
    const current = currentMonthOf(nowMs);
    const { previousMonth } = monthNavigation(current, current);
    const wanted = monthText === undefined || monthText === null || monthText === "" ? current : String(monthText);
    if (wanted !== current && wanted !== previousMonth) throw errors.validation("Choose this month or last month.");
    const { bounds } = resolveMonth(wanted, nowMs);

    const visible = await leaveFollowUpAccess.visibleFor(actor, { nowMs });
    const { departmentIds, organizationId, departmentId, includeChildren, q, page } = selectDepartments(visible, query);
    const { campusId, ordered } = visible;

    const { rows: team, total } = await teamRepository.listPeople(campusId, departmentIds, bounds.first, bounds.last, { search: q, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
    const [months, policy] = await Promise.all([readTeamDayRows({ campusId, people: team, bounds, nowMs }), hrPolicyService.getPolicy()]);

    const people = [];
    for (const person of team) {
      const month = months.get(person.employmentId);
      if (!month) continue;
      const days = month.rows.filter(isUnapplied).map((row) => ({ date: row.date, statusCode: row.statusCode, statusLabel: row.statusLabel, punchText: punchText(row.punches) }));
      if (days.length > 0) people.push({ employmentId: person.employmentId, empNo: person.empNo, fullName: person.fullName, departmentName: person.departmentName, days });
    }

    // The applications still waiting for approval in the same departments (read through the Applications query, limited to the visible departments).
    const today = istParts(nowMs).date;
    const filters = { status: "PENDING", waiting: true, departmentIds, q, hodDays: policy.hodApprovalDays, today }; // waiting: only those at a step, so the count matches the rows
    const base = { campusId, scope: ALL, user: actor, filters };
    const [waitingRows, waitingTotal] = await Promise.all([repo.listApplications({ ...base, limit: WAITING_MAX, offset: 0 }), repo.countApplications(base)]);
    const waitingItems = waitingRows
      .filter((row) => row.waiting)
      .map((row) => ({
        id: row.id,
        applicationNo: applicationLabel(row.applicationNo, row.applicationYear),
        requestId: row.approvalRequestId,
        empNo: row.empNo,
        fullName: row.fullName,
        departmentName: row.departmentName,
        from: row.fromDate,
        to: row.toDate,
        leaveDays: (row.leaveDays / 10).toFixed(1),
        waiting: row.waiting,
        overdue: Boolean(row.waiting.dueOn && today > row.waiting.dueOn),
      }));

    return {
      state: "OK",
      mode: visible.mode,
      today,
      month: bounds.month,
      current,
      previousMonth,
      nextMonth: current,
      firstMonth: previousMonth,
      lastMonth: current,
      canGoBack: bounds.month === current,
      canGoForward: bounds.month === previousMonth,
      organizations: visible.withOrganizations ? organizationsOf(ordered) : [],
      departments: ordered,
      selected: { organizationId, departmentId, includeChildren, q },
      people,
      waiting: { items: waitingItems, total: waitingTotal },
      page: { page, pageSize: PAGE_SIZE, total },
    };
  },
};
