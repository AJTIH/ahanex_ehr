import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { WEEKDAY_SHORT } from "@/features/roster/constants/roster-text";

// The department leave calendar body: people down the side (Emp No and name stay in view while the days scroll sideways), the days of the month across, a mark in a
// cell. `data` = leaveCalendarService.getCalendar. A mark says ONLY that the person is on leave (never which kind), that leave is waiting for approval (outlined),
// a holiday, a weekly off or another off day; a working day with nothing is empty. Employees by Emp No (never the Emp ID). Theme tokens only.
const MARKS = {
  LEAVE: { text: "L", label: "On leave", className: "bg-primary/15 text-primary" },
  WAITING: { text: "L", label: "Leave waiting for approval", className: "border border-primary bg-transparent text-primary" },
  WEEK_OFF: { text: "WO", label: "Weekly off", className: "bg-muted text-muted-foreground" },
  OFF: { text: "O", label: "Day off", className: "bg-muted text-muted-foreground" },
  HOLIDAY: { text: "H", label: "Holiday", className: "bg-chart-3/15 text-chart-3" },
};

function Cell({ cell }) {
  if (!cell) return null;
  if (cell.kind === "OUTSIDE") return <span role="img" aria-label="Not employed on this day" title="Not employed on this day" className="block h-6 w-full bg-muted/50" />;
  const mark = MARKS[cell.kind];
  const half = cell.half ? ", half day" : "";
  const label = cell.kind === "HOLIDAY" && cell.name ? `Holiday: ${cell.name}` : `${mark.label}${half}`;
  return (
    <span role="img" aria-label={label} title={label} data-kind={cell.kind} className={`inline-flex h-6 min-w-6 items-center justify-center rounded px-1 text-[11px] font-semibold ${mark.className}`}>
      {mark.text}
      {cell.half && <span aria-hidden="true">½</span>}
    </span>
  );
}

export function LeaveCalendarGrid({ data }) {
  if (data.people.length === 0) {
    return <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">No employees found for this selection.</p>;
  }
  const present = new Set(data.people.flatMap((person) => Object.values(person.cells).map((cell) => cell.kind)));
  const halfShown = data.people.some((person) => Object.values(person.cells).some((cell) => cell.half));
  const legend = ["LEAVE", "WAITING", "HOLIDAY", "WEEK_OFF", "OFF"].filter((kind) => present.has(kind));

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-lg border" data-testid="leave-calendar">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40">
              <TableHead className="sticky left-0 z-10 min-w-44 bg-muted">Employee</TableHead>
              {data.days.map((day) => (
                <TableHead key={day.date} className={`w-8 min-w-8 px-0 text-center ${day.date === data.today ? "bg-primary/10 text-primary" : ""}`}>
                  <span className="block text-[10px] font-normal text-muted-foreground">{WEEKDAY_SHORT[day.weekday]}</span>
                  <span className="block tabular-nums">{Number(day.date.slice(8))}</span>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.people.map((person) => (
              <TableRow key={person.employmentId} data-emp={person.empNo}>
                <TableCell className="sticky left-0 z-10 bg-background">
                  <span className="block font-medium tabular-nums">{person.empNo}</span>
                  <span className="block text-xs text-muted-foreground">{person.fullName}</span>
                </TableCell>
                {data.days.map((day) => (
                  <TableCell key={day.date} data-date={day.date} className={`w-8 min-w-8 px-0 text-center ${day.date === data.today ? "bg-primary/5" : ""}`}>
                    <Cell cell={person.cells[day.date]} />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell className="sticky left-0 z-10 bg-muted font-medium">On leave (days, everyone in the selection)</TableCell>
              {data.days.map((day) => (
                <TableCell key={day.date} data-total={day.date} className="px-0 text-center text-xs tabular-nums">
                  {data.onLeavePerDay[day.date] ?? ""}
                </TableCell>
              ))}
            </TableRow>
          </TableFooter>
        </Table>
      </div>

      {(legend.length > 0 || halfShown) && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground" aria-label="Marks on this calendar">
          {legend.map((kind) => (
            <li key={kind} className="flex items-center gap-1.5">
              <span className={`inline-flex h-5 min-w-5 items-center justify-center rounded px-1 text-[11px] font-semibold ${MARKS[kind].className}`}>{MARKS[kind].text}</span>
              {MARKS[kind].label}
            </li>
          ))}
          {halfShown && (
            <li className="flex items-center gap-1.5">
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded px-1 text-[11px] font-semibold">½</span>
              Half day
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
