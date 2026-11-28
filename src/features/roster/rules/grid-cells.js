// Small pure helpers over the grid data of rosterQueryService.getGrid(), shared by the grid and the bulk-fill actions.
import { monthOf } from "@/features/roster/rules/calendar";

export const cellKeyOf = (employmentId, date) => `${employmentId}|${date}`;

// Whether the actor may edit this cell now: the month of the date is open for them and the employee is in the department that day.
export function isEditableCell(grid, row, date) {
  const period = grid.periods.find((p) => p.month === monthOf(date));
  return Boolean(period?.canEdit) && Boolean(row.assigned[date]);
}

// The duty code id the cell holds, counting an unsaved edit (`pending`: Map "employmentId|date" -> id | null) over the saved value; null = empty.
export function shiftIdAt(row, date, pending) {
  const key = cellKeyOf(row.employmentId, date);
  if (pending.has(key)) return pending.get(key);
  return row.cells[date]?.shiftId ?? null;
}

// Every editable cell of the grid page as [{ employmentId, date }], optionally of one row (employmentId) or one day (date).
export function editableCells(grid, { employmentId = null, date = null } = {}) {
  const cells = [];
  for (const row of grid.rows) {
    if (employmentId !== null && row.employmentId !== employmentId) continue;
    for (const day of grid.days) {
      if (date !== null && day.date !== date) continue;
      if (isEditableCell(grid, row, day.date)) cells.push({ employmentId: row.employmentId, date: day.date });
    }
  }
  return cells;
}
