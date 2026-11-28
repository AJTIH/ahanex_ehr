import "server-only";
import { errors } from "@/lib/errors";
import * as teamRepository from "@/features/attendance/repositories/teamAttendanceRepository";
import { currentMonthOf, istParts, monthBounds } from "@/features/attendance/rules/month-view";
import { daysWithin } from "@/features/attendance/services/attendanceMonthReader";
import { organizationsOf, selectDepartments } from "@/features/attendance/services/teamAttendanceCore";
import * as rosterRepository from "@/features/roster/repositories/rosterRepository";
import { shiftMonthText } from "@/features/roster/constants/roster-text";
import * as repo from "@/features/leave-application/repositories/leaveApplicationRepository";
import { leaveDayReadService } from "@/features/leave-application/services/leaveDayReadService";
import { leaveFollowUpAccess } from "@/features/leave-application/services/leaveFollowUpAccess";

// The department leave calendar (release LR4) for heads of department and HR: one month, the people of the chosen departments down the side, the days across. A
// cell says only what the viewer is allowed to know: that the person is ON LEAVE (approved; half a day is marked), that leave is WAITING for approval, or that it
// is a holiday / a weekly off / another off day of the published duty roster. NEVER the leave type, its code or the reason (owner decision B3): this file does not
// copy them out of the leave read, so they cannot reach the page.
//
// Who sees which departments: leaveFollowUpAccess (HR by the scope of HR.LEAVE.VIEW, heads by the head records); the people are limited in SQL to those departments
// and a department outside them answers "not found". The month may be up to 12 months back and 12 ahead (leave is planned ahead; an unpublished roster simply shows
// no weekly offs). One page of 20 people; the leave, the roster and the holidays of the page are read once for the whole page, never per person.
const PAGE_SIZE = 20;
const RANGE_MONTHS = 12;
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

const groupBy = (list, key) => {
  const map = new Map();
  for (const item of list) {
    if (!map.has(item[key])) map.set(item[key], []);
    map.get(item[key]).push(item);
  }
  return map;
};

export const leaveCalendarService = {
  // query: { organizationId, departmentId, includeChildren (default true), q, page }; monthText: 'YYYY-MM' (blank = this month).
  // -> { state, mode, today, month, current, previousMonth, nextMonth, firstMonth, lastMonth, canGoBack, canGoForward, organizations, departments, selected, page,
  //      days: [{ date, weekday }], onLeavePerDay: { [date]: "2.5" } (days of approved leave in the whole selection, only the days that have any),
  //      people: [{ employmentId, empNo, fullName, departmentName, cells: { [date]: { kind: 'LEAVE' | 'WAITING' | 'WEEK_OFF' | 'OFF' | 'HOLIDAY' | 'OUTSIDE', half?, name? } } }] }
  // A working day with nothing has no cell. `half` only on LEAVE / WAITING for half a day; `name` only on HOLIDAY.
  async getCalendar(actor, query = {}, monthText, { nowMs = Date.now() } = {}) {
    const current = currentMonthOf(nowMs);
    const wanted = monthText === undefined || monthText === null || monthText === "" ? current : String(monthText);
    if (!MONTH_PATTERN.test(wanted) || wanted < shiftMonthText(current, -RANGE_MONTHS) || wanted > shiftMonthText(current, RANGE_MONTHS)) {
      throw errors.validation("Choose a month within a year of today.");
    }
    const bounds = monthBounds(wanted);

    const visible = await leaveFollowUpAccess.visibleFor(actor, { nowMs });
    const { departmentIds, organizationId, departmentId, includeChildren, q, page } = selectDepartments(visible, query);
    const { campusId, ordered } = visible;

    const { rows: team, total } = await teamRepository.listPeople(campusId, departmentIds, bounds.first, bounds.last, { search: q, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
    const ids = team.map((person) => person.employmentId);
    const organizations = [...new Set(team.map((person) => person.organizationId))];
    const [leaveBy, rosterAll, counts, holidayPairs] = await Promise.all([
      leaveDayReadService.listForMany(ids, bounds.first, bounds.last),
      ids.length > 0 ? rosterRepository.listPublishedDaysForMany(ids, bounds.first, bounds.last) : [],
      repo.listApprovedLeaveCounts(departmentIds, bounds.first, bounds.last),
      Promise.all(organizations.map(async (id) => [id, await rosterRepository.listHolidays(campusId, id, bounds.first, bounds.last)])),
    ]);
    const rosterBy = groupBy(rosterAll, "employmentId");
    const holidaysBy = new Map(holidayPairs.map(([id, list]) => [id, new Map(list.map((h) => [h.date, h.name]))]));

    const people = team.map((person) => {
      const inside = new Set(daysWithin(person, bounds));
      const leave = new Map((leaveBy.get(person.employmentId) ?? []).map((day) => [day.date, day]));
      const roster = new Map((rosterBy.get(person.employmentId) ?? []).map((day) => [day.date, day]));
      const holidays = holidaysBy.get(person.organizationId) ?? new Map();
      const cells = {};
      for (const date of bounds.days) {
        if (!inside.has(date)) {
          cells[date] = { kind: "OUTSIDE" };
          continue;
        }
        const taken = leave.get(date);
        if (taken) {
          // Only whether it is approved or waiting, and whether it is half a day: nothing else of the leave is copied.
          cells[date] = { kind: taken.status === "APPROVED" ? "LEAVE" : "WAITING", ...(taken.tenths === 5 ? { half: true } : {}) };
          continue;
        }
        const planned = roster.get(date);
        if (planned?.kind === "WEEKLY_OFF") cells[date] = { kind: "WEEK_OFF" };
        else if (planned?.kind === "OTHER_OFF") cells[date] = { kind: "OFF" };
        else if (!planned && holidays.has(date)) cells[date] = { kind: "HOLIDAY", name: holidays.get(date) };
      }
      return { employmentId: person.employmentId, empNo: person.empNo, fullName: person.fullName, departmentName: person.departmentName, cells };
    });

    const onLeavePerDay = {};
    for (const [date, tenths] of counts) if (tenths > 0) onLeavePerDay[date] = (tenths / 10).toFixed(1);

    return {
      state: "OK",
      mode: visible.mode,
      today: istParts(nowMs).date,
      month: bounds.month,
      current,
      previousMonth: shiftMonthText(bounds.month, -1),
      nextMonth: shiftMonthText(bounds.month, 1),
      firstMonth: shiftMonthText(current, -RANGE_MONTHS),
      lastMonth: shiftMonthText(current, RANGE_MONTHS),
      canGoBack: bounds.month > shiftMonthText(current, -RANGE_MONTHS),
      canGoForward: bounds.month < shiftMonthText(current, RANGE_MONTHS),
      organizations: visible.withOrganizations ? organizationsOf(ordered) : [],
      departments: ordered,
      selected: { organizationId, departmentId, includeChildren, q },
      days: bounds.days.map((date) => ({ date, weekday: new Date(`${date}T00:00:00Z`).getUTCDay() })),
      onLeavePerDay,
      people,
      page: { page, pageSize: PAGE_SIZE, total },
    };
  },
};
