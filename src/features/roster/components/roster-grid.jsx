"use client";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { RosterCell } from "@/features/roster/components/roster-cell";
import { TONE_CELL, TONE_HEAD, WEEKDAY_LONG, WEEKDAY_SHORT, cellTipLines, dayText, dayTone } from "@/features/roster/constants/roster-text";
import { monthOf } from "@/features/roster/rules/calendar";
import { cellKeyOf as cellKey, isEditableCell } from "@/features/roster/rules/grid-cells";

// The table of a department's roster: Emp No and name down the left (they stay while the days scroll), one column per day, one duty
// code per cell. `grid` is rosterQueryService.getGrid(); `pending` is the Map of unsaved edits (key "employmentId|date" -> shiftId | null)
// and `onCellChange(employmentId, date, shiftId | null)` records one. The grid scrolls sideways inside its own card, never the page.
// Sundays and second Saturdays share one colour, days of the holiday calendar have another (header and cells; see dayTone); every cell has
// a tooltip with the employee, the day and the duty.
// Bulk fill: when `onRowAction(row, "copy" | "choose")` / `onColumnAction(day, "copy" | "choose")` are given, a click on an employee's
// name or on a day's header opens a small menu (copy the first day's / the top employee's duty to all, or choose a duty for all); the
// menu is only offered where at least one cell of that row / column is editable.
// Employees are shown by Emp No only.
export function RosterGrid({ grid, pending, onCellChange, onRowAction, onColumnAction }) {
  const shiftsById = new Map(grid.shifts.map((s) => [s.id, s]));
  const periodByMonth = new Map(grid.periods.map((p) => [p.month, p]));

  function valueOf(row, date) {
    const key = cellKey(row.employmentId, date);
    if (!pending.has(key)) return row.cells[date] ?? null;
    const shiftId = pending.get(key);
    return shiftId === null ? null : { shiftId, code: shiftsById.get(shiftId)?.code ?? "" };
  }

  return (
    <TooltipProvider delayDuration={300}>
      <div id="roster-grid" className="rounded-lg border">
        <Table className="w-max min-w-full">
          <TableHeader>
            <TableRow>
              <TableHead className="sticky left-0 z-20 w-24 min-w-24 bg-background">Emp No</TableHead>
              <TableHead className="sticky left-24 z-20 min-w-44 bg-background">Name</TableHead>
              {grid.days.map((day) => {
                const tone = dayTone(day);
                const dayName = `${WEEKDAY_LONG[day.weekday]} ${dayText(day.date)}`;
                const headContent = (
                  <div className="flex flex-col items-center gap-0.5 leading-none">
                    <span className={`text-[10px] font-normal ${tone === "weekoff" ? "" : "text-muted-foreground"}`}>{WEEKDAY_SHORT[day.weekday]}</span>
                    <span>{Number(day.date.slice(8))}</span>
                    {day.holiday ? (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span role="img" aria-label={`Holiday: ${day.holiday}`} data-holiday="true" className="size-1.5 rounded-full bg-warning" />
                        </TooltipTrigger>
                        <TooltipContent>{day.holiday}</TooltipContent>
                      </Tooltip>
                    ) : (
                      <span className="size-1.5" />
                    )}
                  </div>
                );
                const columnEditable = Boolean(onColumnAction) && grid.rows.some((row) => isEditableCell(grid, row, day.date));
                return (
                  <TableHead
                    key={day.date}
                    className={`min-w-11 px-1 text-center ${tone ? TONE_HEAD[tone] : ""}`}
                    data-tone={tone ?? undefined}
                    aria-label={dayName}
                  >
                    {columnEditable ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button type="button" aria-label={`Fill options for ${dayName}`} className="mx-auto flex w-full cursor-pointer justify-center rounded outline-none hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring">
                            {headContent}
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="center">
                          <DropdownMenuLabel>{dayName}</DropdownMenuLabel>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onSelect={() => onColumnAction(day, "copy")}>Copy the top employee&apos;s duty to all employees</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => onColumnAction(day, "choose")}>Choose a duty for all employees…</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : (
                      headContent
                    )}
                  </TableHead>
                );
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {grid.rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={grid.days.length + 2} className="h-20 text-center text-sm text-muted-foreground">
                  {grid.department.hasChildren
                    ? "No employee is assigned directly to this department. Staff of its sub-departments are rostered in their own departments."
                    : "No employee is assigned to this department in these dates."}
                </TableCell>
              </TableRow>
            ) : (
              grid.rows.map((row) => (
                <TableRow key={row.employmentId}>
                  <TableCell className="sticky left-0 z-10 bg-background font-mono text-xs">{row.empNo}</TableCell>
                  <TableCell className="sticky left-24 z-10 bg-background font-medium">
                    {onRowAction && grid.days.some((day) => isEditableCell(grid, row, day.date)) ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button type="button" aria-label={`Fill options for Emp No ${row.empNo}`} className="cursor-pointer rounded text-left font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                            {row.fullName}
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start">
                          <DropdownMenuLabel>Emp No {row.empNo} · {row.fullName}</DropdownMenuLabel>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onSelect={() => onRowAction(row, "copy")}>Copy the first day&apos;s duty to all days</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => onRowAction(row, "choose")}>Choose a duty for all days…</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : (
                      row.fullName
                    )}
                  </TableCell>
                  {grid.days.map((day) => {
                    const period = periodByMonth.get(monthOf(day.date));
                    const assigned = row.assigned[day.date];
                    const editable = Boolean(period?.canEdit) && assigned;
                    const key = cellKey(row.employmentId, day.date);
                    const value = valueOf(row, day.date);
                    const tone = dayTone(day);
                    const reason = editable ? null : !assigned ? "Not in this department on this day" : period?.isLocked ? "This month is locked" : "You cannot edit this month";
                    return (
                      <TableCell key={day.date} className={`px-0.5 py-1 text-center ${tone ? TONE_CELL[tone] : ""}`} data-tone={tone ?? undefined}>
                        <RosterCell
                          value={value}
                          shifts={grid.shifts}
                          disabled={!editable}
                          pending={pending.has(key)}
                          label={`Emp No ${row.empNo}, ${dayText(day.date)}`}
                          tone={tone}
                          tip={cellTipLines({
                            empNo: row.empNo,
                            fullName: row.fullName,
                            day,
                            shift: value ? shiftsById.get(value.shiftId) : null,
                            code: value?.code ?? "",
                            pending: pending.has(key),
                            reason,
                          })}
                          onChange={(shiftId) => onCellChange(row.employmentId, day.date, shiftId)}
                        />
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
      <ul aria-label="Colour key" className="mt-2 flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
        <li className="flex items-center gap-1.5">
          <span className="size-3 rounded-sm bg-destructive/20" /> Sunday and second Saturday
        </li>
        <li className="flex items-center gap-1.5">
          <span className="size-3 rounded-sm bg-warning/30" /> Holiday (from the holiday calendar)
        </li>
        <li className="flex items-center gap-1.5">
          <span className="relative size-3 rounded-sm border border-foreground/25 after:absolute after:-top-1 after:-right-1 after:size-2 after:rounded-full after:bg-primary after:ring-2 after:ring-background" /> Unsaved change
        </li>
      </ul>
    </TooltipProvider>
  );
}
