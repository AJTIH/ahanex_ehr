// "Copy from previous month" rules, pure. A target date takes the entry of the SAME WEEKDAY four weeks earlier (28 days), or
// eight weeks earlier (56 days) when four weeks back is still inside the target month - so a 4-week rotation repeats
// exactly, and the source always lies in the previous month.
import { addDays } from "@/features/leave-balance/rules/dates";
import { datesBetween, monthEnd, monthOf, previousMonthStart } from "@/features/roster/rules/calendar";

export function copySourceDate(targetIso) {
  const sourceMonth = previousMonthStart(monthOf(targetIso)).slice(0, 7);
  for (const weeks of [4, 8]) {
    const candidate = addDays(targetIso, -7 * weeks);
    if (candidate.slice(0, 7) === sourceMonth) return candidate;
  }
  throw new Error(`copySourceDate: no source for ${targetIso}`); // unreachable: a month has at least 28 days
}

// -> { cells: [{ employmentId, date, shiftId }], skipped: { alreadyFilled, notInDepartment, shiftNotAllowed, noSource } }
//   employees        [{ employmentId }]  everyone who may be in the department's grid this month
//   sourceEntries    [{ employmentId, date, shiftId }]  slot 1 of the previous month
//   targetCells      [{ employmentId, date }]  cells of the target month that already hold an entry
//   allowedShiftIds  Set of active shifts in the department's matrix
//   assignmentOn     (employmentId, date) -> true when the employee is live and assigned to this department that day
// Only dates of `targetMonth` are produced, and an existing cell is never overwritten. Checked per cell, in this order:
// nothing to copy, already filled, not in the department that day, code no longer allowed.
export function planCopy({ targetMonth, employees, sourceEntries, targetCells, allowedShiftIds, assignmentOn }) {
  const source = new Map(sourceEntries.map((e) => [`${e.employmentId}|${e.date}`, e.shiftId]));
  const filled = new Set(targetCells.map((c) => `${c.employmentId}|${c.date}`));
  const days = datesBetween(targetMonth, monthEnd(targetMonth));
  const cells = [];
  const skipped = { alreadyFilled: 0, notInDepartment: 0, shiftNotAllowed: 0, noSource: 0 };

  for (const { employmentId } of employees) {
    for (const date of days) {
      const shiftId = source.get(`${employmentId}|${copySourceDate(date)}`);
      if (shiftId == null) skipped.noSource += 1;
      else if (filled.has(`${employmentId}|${date}`)) skipped.alreadyFilled += 1;
      else if (!assignmentOn(employmentId, date)) skipped.notInDepartment += 1;
      else if (!allowedShiftIds.has(shiftId)) skipped.shiftNotAllowed += 1;
      else cells.push({ employmentId, date, shiftId });
    }
  }
  return { cells, skipped };
}
