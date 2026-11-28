// Bulk fill of the roster grid ("fill this row / column / sheet with one duty"), pure. It only decides WHICH cells get WHICH duty code; the
// grid page keeps the result as unsaved edits, and the server still checks every cell on Save (rights, lock, department matrix, assignment).
import { weekdayOf } from "@/features/roster/rules/calendar";

// -> { changes: [{ employmentId, date, shiftId }], weekOffDays, skippedFilled, unchanged }
//   cells      [{ employmentId, date }]  the cells the caller found editable (assigned that day, month open, edit right)
//   valueOf    (employmentId, date) -> shiftId | null  what the cell holds now (saved value, or the unsaved edit over it)
//   shiftId    the duty code to set
//   weekOff    { enabled, shiftId }  when enabled, every Sunday gets weekOff.shiftId instead of `shiftId`
//   replace    false = leave cells that already hold a duty alone (counted in skippedFilled)
// A cell that already holds the code it would get is not a change (counted in unchanged). weekOffDays counts the Sundays set to the week-off code.
export function planFill({ cells, valueOf, shiftId, weekOff = { enabled: false, shiftId: null }, replace = true }) {
  const changes = [];
  let weekOffDays = 0;
  let skippedFilled = 0;
  let unchanged = 0;
  const useWeekOff = Boolean(weekOff?.enabled && weekOff.shiftId != null);

  for (const cell of cells) {
    const sunday = useWeekOff && weekdayOf(cell.date) === 0;
    const target = sunday ? weekOff.shiftId : shiftId;
    const current = valueOf(cell.employmentId, cell.date) ?? null;
    if (current !== null && !replace) skippedFilled += 1;
    else if (current === target) unchanged += 1;
    else {
      changes.push({ employmentId: cell.employmentId, date: cell.date, shiftId: target });
      if (sunday) weekOffDays += 1;
    }
  }
  return { changes, weekOffDays, skippedFilled, unchanged };
}
