import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

// The Attendance sheet on screen: one row per employee (Emp No only), one column per day with the HR code, and the totals at the right. `model` is the
// shared sheet model (rules/sheet-model.js) - the same one the Excel and PDF files are built from. Colours are theme tokens; the code is always in the
// cell, so colour is never the only signal.
const TONE_CLASS = Object.freeze({
  danger: "font-bold text-destructive",
  warn: "font-bold text-warning",
  off: "text-muted-foreground",
  leave: "font-semibold text-primary",
  none: "",
});

export function AttendanceSheetTable({ model }) {
  if (model.rows.length === 0) {
    return <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">No employees for this selection.</p>;
  }
  const legendLabel = new Map(model.legend.map((item) => [item.code, item.label]));
  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-xl border" data-testid="attendance-sheet">
        <Table className="text-xs">
          <TableHeader>
            <TableRow className="bg-muted/40">
              <TableHead rowSpan={2} className="sticky left-0 z-10 bg-muted/40">Emp No</TableHead>
              <TableHead rowSpan={2} className="sticky left-16 z-10 min-w-40 bg-muted/40">Name</TableHead>
              {model.dayColumns.map((day) => (
                <TableHead key={day.date} className="px-1 text-center text-[10px] font-normal text-muted-foreground">
                  {day.weekday}
                </TableHead>
              ))}
              {model.totalColumns.map((column) => (
                <TableHead key={column.key} rowSpan={2} className="px-1.5 text-center">
                  {column.label}
                </TableHead>
              ))}
            </TableRow>
            <TableRow className="bg-muted/40">
              {model.dayColumns.map((day) => (
                <TableHead key={day.date} className="px-1 text-center">
                  {day.day}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {model.rows.map((person) => (
              <TableRow key={person.empNo}>
                <TableCell className="sticky left-0 z-10 bg-background font-medium tabular-nums">{person.empNo}</TableCell>
                <TableCell className="sticky left-16 z-10 min-w-40 bg-background">
                  <div className="font-medium">{person.fullName}</div>
                  {person.departmentName && <div className="text-[10px] text-muted-foreground">{person.departmentName}</div>}
                </TableCell>
                {person.cells.map((cell, i) => (
                  <TableCell key={i} title={cell.code ? legendLabel.get(cell.code) : undefined} className={cn("px-1 text-center", TONE_CLASS[cell.tone])}>
                    {cell.code}
                  </TableCell>
                ))}
                {model.totalColumns.map((column) => (
                  <TableCell key={column.key} className="px-1.5 text-center font-semibold tabular-nums">
                    {person.totals ? person.totals[column.key] : <span className="text-muted-foreground">—</span>}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {model.legend.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {model.legend.map((item) => `${item.code} = ${item.label}`).join(" · ")}
        </p>
      )}
    </div>
  );
}
