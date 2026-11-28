import "server-only";
import * as rosterRepository from "@/features/roster/repositories/rosterRepository";
import { holdsRosterRight, requireRosterRight, rosterScopeFor } from "@/features/roster/services/rosterAccess";
import { getLockSettings } from "@/features/roster/services/rosterSettings";
import { datesBetween, monthsTouched, weekdayOf } from "@/features/roster/rules/calendar";
import { isLocked, lockInstant } from "@/features/roster/rules/lock";
import { GRID_PAGE_SIZE_MAX, PERIOD_STATUS } from "@/features/roster/constants/roster-constants";
import { gridQuerySchema } from "@/features/roster/validations/roster-validation";

// Reads for the duty roster screens. Every read needs HR.ROSTER.VIEW for the department. Employees are shown by Emp No only.

const VIEW = "HR.ROSTER.VIEW";
const EDIT = "HR.ROSTER.EDIT";
const PUBLISH = "HR.ROSTER.PUBLISH";

export const rosterQueryService = {
  // The departments the actor may see rosters of (their VIEW scope), for the picker.
  async listDepartments(actor) {
    const scope = await rosterScopeFor(actor, VIEW);
    return rosterRepository.listDepartments(actor.activeCampusId, { scope, user: actor });
  },

  // One page of a department's grid for [from, to]. `query` is the raw URL query (departmentId, mode, month | from + to, page, size, q).
  async getGrid(actor, query, { now = new Date() } = {}) {
    const { departmentId, from, to, page, size, q } = gridQuerySchema.parse(query);
    const department = await requireRosterRight(actor, VIEW, departmentId);
    const pageSize = Math.min(size ?? GRID_PAGE_SIZE_MAX, GRID_PAGE_SIZE_MAX);
    const days = datesBetween(from, to);
    const months = monthsTouched(from, to);

    const [settings, people, shifts, holidays, periods] = await Promise.all([
      getLockSettings(),
      rosterRepository.listPeople(actor.activeCampusId, department.id, from, to, { search: q, limit: pageSize, offset: (page - 1) * pageSize }),
      rosterRepository.listApprovedShifts(department.id),
      rosterRepository.listHolidays(actor.activeCampusId, department.organizationId, from, to),
      rosterRepository.listPeriods(department.id, months),
    ]);
    const employmentIds = people.rows.map((p) => p.employmentId);
    const [windows, entries] = await Promise.all([
      rosterRepository.listAssignmentWindows(department.id, employmentIds, from, to),
      rosterRepository.listEntries(department.id, employmentIds, from, to),
    ]);

    const holidayByDate = new Map(holidays.map((h) => [h.date, h.name]));
    const periodByMonth = new Map(periods.map((p) => [p.month, p]));
    const mayEdit = holdsRosterRight(actor, EDIT, department);
    const mayPublish = holdsRosterRight(actor, PUBLISH, department);

    const periodList = months.map((month) => {
      const period = periodByMonth.get(month) ?? null;
      const locked = isLocked(month, now, settings);
      const status = period?.status ?? PERIOD_STATUS.NONE;
      return {
        month,
        status,
        token: period?.token ?? null,
        publishedAt: period?.publishedAt ?? null,
        entryCount: period?.entryCount ?? 0,
        isLocked: locked,
        lockAt: lockInstant(month, settings).toISOString(),
        canEdit: mayEdit && !locked,
        canPublish: mayPublish && !locked && status === PERIOD_STATUS.DRAFT,
      };
    });

    const entriesBy = new Map();
    for (const e of entries) if (e.slotNo === 1) entriesBy.set(`${e.employmentId}|${e.date}`, { shiftId: e.shiftId, code: e.code });
    const windowsBy = new Map();
    for (const w of windows) windowsBy.set(w.employmentId, [...(windowsBy.get(w.employmentId) ?? []), w]);

    const rows = people.rows.map((person) => {
      const mine = windowsBy.get(person.employmentId) ?? [];
      const cells = {};
      const assigned = {};
      for (const date of days) {
        assigned[date] = mine.some((w) => w.from <= date && date <= w.to);
        const entry = entriesBy.get(`${person.employmentId}|${date}`);
        if (entry) cells[date] = entry;
      }
      return { employmentId: person.employmentId, empNo: person.empNo, fullName: person.fullName, cells, assigned };
    });

    return {
      department: { id: department.id, name: department.name, organizationName: department.organizationName, hasChildren: department.hasChildren },
      from,
      to,
      days: days.map((date) => ({ date, weekday: weekdayOf(date), holiday: holidayByDate.get(date) ?? null })),
      shifts: shifts.map((s) => ({ id: s.id, code: s.code, name: s.name, kind: s.kind, startTime: s.startTime, endTime: s.endTime })),
      periods: periodList,
      rows,
      page: { page, pageSize, total: people.total },
    };
  },
};
