"use client";

import { useState } from "react";
import { ClipboardList } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EXPLAINED_STATUSES, HR_CODE_LABEL, ROW_TINT_CLASS, STATUS_LABEL, STATUS_TONE_CLASS } from "@/features/attendance/constants/attendance-rule-constants";
import { OneHourSheet } from "@/features/attendance-request/components/one-hour-sheet";
import { RegularizationSheet } from "@/features/attendance-request/components/regularization-sheet";
import { STATUS_LABELS as REQUEST_STATUS_WORDS } from "@/features/attendance-request/constants/request-constants";

// The month as an attendance sheet, one row a day (a table from the medium width up, cards below it), laid out like the paper sheet HR knows:
//   # | Date | Emp No | Shift time (In, Out) | Punch data (In, Out) | Hours | LIN (late in, minutes) | EGO (early going out, minutes) | Status code
// Rows are tinted by status (green off day, amber holiday, red a day that costs something); the status is always also a code with its words (aria-label,
// legend, details). The "#" button opens that day's details: the explanation, the duty plan and every punch with its device (nothing depends on hover).
// `rows` come from month-view.js; `empNo` is the Emp No of the person (never the Emp ID); it is the same for every row.
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dateText = (row) => `${row.date.slice(8)}-${row.date.slice(5, 7)}-${row.date.slice(0, 4)}`;
const dayNote = (row) => (row.holiday ? `Holiday: ${row.holiday}` : row.weekOffLabel);
const fullDate = (row) => `${WEEKDAY[row.weekday]}, ${dateText(row)}`;
const isOff = (row) => ["WEEK_OFF", "OTHER_OFF", "HOLIDAY", "NOT_ROSTERED", "NOT_JOINED", "RESIGNED"].includes(row.status) && row.punches.length === 0;
const explained = (row) => EXPLAINED_STATUSES.includes(row.status);

// The HR code of the day (P, LC, WOFF ...) in a coloured chip. The accessible name is the status in words, and the legend explains every code on the sheet.
export function StatusChip({ status, code, label, className = "" }) {
  const words = label ?? STATUS_LABEL[status];
  return (
    <Badge variant="outline" className={`min-w-9 justify-center font-semibold ${STATUS_TONE_CLASS[status]} ${className}`} aria-label={words} title={words}>
      {code}
    </Badge>
  );
}

// Late-in / early-going minutes: a plain muted 0, an amber figure within what is allowed, a red one when it counts against the person.
function Minutes({ value, counted, what }) {
  if (!value) return <span className="text-muted-foreground tabular-nums" aria-label={`No ${what}`}>0</span>;
  const tone = counted ? "bg-destructive/15 text-destructive" : "bg-chart-3/15 text-chart-3";
  return (
    <span className={`inline-flex min-w-7 justify-center rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums ${tone}`} aria-label={`${what} ${value} minutes${counted ? ", counted" : ", within what is allowed"}`}>
      {value}
    </span>
  );
}

function DetailsButton({ row, onOpen }) {
  return (
    <Button type="button" variant="ghost" size="icon" className="size-7 text-primary" aria-label={`Details of ${fullDate(row)}`} onClick={() => onOpen(row)}>
      <ClipboardList />
    </Button>
  );
}

// The requests of a day, on My attendance only (`onRequest` is null on someone else's sheet): the status of a missed-punch request or a one-hour permission the day has,
// and the buttons to ask for one while it still can be asked for (the server checks everything again).
function RequestBlock({ row, onRequest }) {
  const wanted = Boolean(row.regulariseUntil) || row.oneHourOpen || row.regularisation || row.permission;
  if (!onRequest || !wanted) return null;
  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-3" data-testid="day-requests">
      <p className="font-medium">Requests</p>
      {row.regularisation && <p>Missed-punch request: {REQUEST_STATUS_WORDS[row.regularisation.status] ?? row.regularisation.status}.</p>}
      {row.permission && (
        <p>
          One-hour permission: {REQUEST_STATUS_WORDS[row.permission.status] ?? row.permission.status}
          {row.permission.permittedFrom ? `, permitted hour ${row.permission.permittedFrom} to ${row.permission.permittedTo}` : ""}.
        </p>
      )}
      {row.regulariseUntil && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" onClick={() => onRequest("regularization", row.date)}>Request regularisation</Button>
          <span className="text-xs text-muted-foreground">Last day to ask: {row.regulariseUntil.slice(8)}-{row.regulariseUntil.slice(5, 7)}-{row.regulariseUntil.slice(0, 4)}</span>
        </div>
      )}
      {row.oneHourOpen && (
        <div>
          <Button type="button" size="sm" variant="outline" onClick={() => onRequest("oneHour", row.date)}>Request one-hour permission</Button>
        </div>
      )}
    </div>
  );
}

function DayDialog({ row, empNo, onClose, onRequest = null }) {
  return (
    <Dialog open={Boolean(row)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        {row && (
          <>
            <DialogHeader>
              <DialogTitle>{fullDate(row)}</DialogTitle>
              <DialogDescription>
                Emp No {empNo}
                {dayNote(row) ? ` · ${dayNote(row)}` : ""}
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-3 text-sm">
              <div className="flex items-center gap-2">
                <StatusChip status={row.status} code={row.statusCode} label={row.statusLabel} />
                <span className="font-medium">{row.statusLabel}</span>
              </div>
              <p>{row.sentence}</p>
              {row.waitingLeave && <p className="text-muted-foreground">A leave application for this day is waiting for approval.</p>}
              <RequestBlock row={row} onRequest={onRequest} />
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
                {row.leave && (
                  <>
                    <dt className="text-muted-foreground">Leave</dt>
                    <dd>{row.leave.name}{row.leave.tenths === 5 ? " (half day)" : ""}</dd>
                  </>
                )}
                <dt className="text-muted-foreground">Duty plan</dt>
                <dd>{row.planText}</dd>
                <dt className="text-muted-foreground">Shift</dt>
                <dd className="tabular-nums">{row.shiftInText} – {row.shiftOutText}</dd>
                <dt className="text-muted-foreground">Counted in / out</dt>
                <dd className="tabular-nums">{row.inText} / {row.outText}</dd>
                <dt className="text-muted-foreground">Worked</dt>
                <dd className="tabular-nums">{row.workedText}</dd>
              </dl>
              <div>
                <p className="mb-1 font-medium">Punches</p>
                {row.punches.length === 0 ? (
                  <p className="text-muted-foreground">No punches on this day.</p>
                ) : (
                  <ul className="flex flex-col gap-0.5">
                    {row.punches.map((punch, index) => (
                      <li key={`${punch.timeText}-${index}`} className="tabular-nums">
                        {punch.timeText} <span className="text-muted-foreground">· {punch.deviceText}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

// The codes that appear this month, in HR's order, with HR's words; then any other code (a leave type that has no code of HR's list shows its own) with the leave
// type's name, so every code on the sheet is explained.
function Legend({ rows }) {
  const present = Object.keys(HR_CODE_LABEL).filter((code) => rows.some((row) => row.statusCode === code));
  const others = [];
  for (const row of rows) {
    if (row.codeLabel && row.statusCode && !(row.statusCode in HR_CODE_LABEL) && !others.some((other) => other.code === row.statusCode)) others.push({ code: row.statusCode, label: row.codeLabel });
  }
  if (present.length === 0 && others.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground" aria-label="Attendance codes used this month">
      {present.map((code) => (
        <li key={code} className="flex items-center gap-1.5">
          <span className="inline-flex min-w-9 justify-center rounded-md border px-1.5 py-0.5 font-semibold text-foreground">{code}</span>
          {HR_CODE_LABEL[code]}
        </li>
      ))}
      {others.map((other) => (
        <li key={other.code} className="flex items-center gap-1.5">
          <span className="inline-flex min-w-9 justify-center rounded-md border px-1.5 py-0.5 font-semibold text-foreground">{other.code}</span>
          {other.label}
        </li>
      ))}
      <li className="flex items-center gap-1.5">LIN = late in, minutes · EGO = early going out, minutes</li>
    </ul>
  );
}

// `canRequest`: this is the signed-in person's OWN sheet (My attendance), so the day's details offer the missed-punch and one-hour requests; Team attendance and the
// Attendance report show someone else's sheet and never do.
export function MyAttendanceDays({ rows, empNo, canRequest = false }) {
  const [open, setOpen] = useState(null);
  const [request, setRequest] = useState(null); // { type: 'regularization' | 'oneHour', date }: the sheet being opened for a day
  return (
    <div className="flex flex-col gap-3">
      <div className="hidden rounded-xl border md:block" data-testid="days-table">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40">
              <TableHead rowSpan={2} className="w-10 text-center">#</TableHead>
              <TableHead rowSpan={2}>Date</TableHead>
              <TableHead rowSpan={2} className="hidden lg:table-cell">Emp No</TableHead>
              <TableHead colSpan={2} className="border-l text-center">Shift time</TableHead>
              <TableHead colSpan={2} className="border-l text-center">Punch data</TableHead>
              <TableHead rowSpan={2} className="border-l text-center">Hours</TableHead>
              <TableHead rowSpan={2} className="text-center" title="Late in, minutes">LIN</TableHead>
              <TableHead rowSpan={2} className="text-center" title="Early going out, minutes">EGO</TableHead>
              <TableHead rowSpan={2}>Status</TableHead>
            </TableRow>
            <TableRow className="bg-muted/40">
              <TableHead className="border-l text-center">In</TableHead>
              <TableHead className="text-center">Out</TableHead>
              <TableHead className="border-l text-center">In</TableHead>
              <TableHead className="text-center">Out</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.date} data-date={row.date} data-status={row.status} className={ROW_TINT_CLASS[row.status]}>
                <TableCell className="text-center"><DetailsButton row={row} onOpen={setOpen} /></TableCell>
                <TableCell className="whitespace-nowrap">
                  <p className="font-medium tabular-nums">{dateText(row)}</p>
                  <p className="text-xs text-muted-foreground">{WEEKDAY[row.weekday]}{dayNote(row) ? ` · ${dayNote(row)}` : ""}</p>
                </TableCell>
                <TableCell className="hidden tabular-nums lg:table-cell">{empNo}</TableCell>
                {isOff(row) ? (
                  <TableCell colSpan={4} className="border-l text-center text-muted-foreground">{row.planText}</TableCell>
                ) : (
                  <>
                    <TableCell className="border-l text-center tabular-nums">{row.shiftInText}</TableCell>
                    <TableCell className="text-center tabular-nums">{row.shiftOutText}</TableCell>
                    <TableCell className="border-l text-center tabular-nums">{row.inText}</TableCell>
                    <TableCell className="text-center tabular-nums">{row.outText}</TableCell>
                  </>
                )}
                <TableCell className="border-l text-center tabular-nums">{row.workedText}</TableCell>
                <TableCell className="text-center"><Minutes value={row.lateMinutes} counted={row.lateWithoutReason} what="Late in" /></TableCell>
                <TableCell className="text-center"><Minutes value={row.earlyMinutes} counted={row.earlyGoing} what="Early going" /></TableCell>
                <TableCell className="max-w-72 whitespace-normal">
                  <div className="flex flex-col items-start gap-1">
                    <StatusChip status={row.status} code={row.statusCode} label={row.statusLabel} />
                    {explained(row) && <p className="text-xs text-muted-foreground">{row.sentence}</p>}
                    {row.waitingLeave && <p className="text-xs text-muted-foreground">Leave waiting for approval</p>}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <ul className="flex flex-col gap-2 md:hidden" data-testid="days-cards">
        {rows.map((row) => (
          <li key={row.date} data-date={row.date} data-status={row.status} className={`flex flex-col gap-2 rounded-xl border p-3 ${ROW_TINT_CLASS[row.status] ?? ""}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-medium tabular-nums">{dateText(row)}</p>
                <p className="text-xs text-muted-foreground">{WEEKDAY[row.weekday]}{dayNote(row) ? ` · ${dayNote(row)}` : ""}</p>
              </div>
              <div className="flex items-center gap-1">
                <StatusChip status={row.status} code={row.statusCode} label={row.statusLabel} />
                <DetailsButton row={row} onOpen={setOpen} />
              </div>
            </div>
            {isOff(row) ? (
              <p className="text-sm text-muted-foreground">{row.planText}</p>
            ) : (
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm">
                <div><dt className="text-xs text-muted-foreground">Shift</dt><dd className="tabular-nums">{row.shiftInText} – {row.shiftOutText}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Punch</dt><dd className="tabular-nums">{row.inText} – {row.outText}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Hours</dt><dd className="tabular-nums">{row.workedText}</dd></div>
                <div className="flex gap-3">
                  <div><dt className="text-xs text-muted-foreground">LIN</dt><dd><Minutes value={row.lateMinutes} counted={row.lateWithoutReason} what="Late in" /></dd></div>
                  <div><dt className="text-xs text-muted-foreground">EGO</dt><dd><Minutes value={row.earlyMinutes} counted={row.earlyGoing} what="Early going" /></dd></div>
                </div>
              </dl>
            )}
            {explained(row) && <p className="text-xs text-muted-foreground">{row.sentence}</p>}
            {row.waitingLeave && <p className="text-xs text-muted-foreground">Leave waiting for approval</p>}
          </li>
        ))}
      </ul>

      <Legend rows={rows} />
      <DayDialog
        row={open}
        empNo={empNo}
        onClose={() => setOpen(null)}
        onRequest={canRequest ? (type, date) => { setOpen(null); setRequest({ type, date }); } : null}
      />
      {request?.type === "regularization" && <RegularizationSheet key={request.date} defaultDate={request.date} open onOpenChange={(next) => !next && setRequest(null)} hideTrigger />}
      {request?.type === "oneHour" && <OneHourSheet key={request.date} defaultDate={request.date} open onOpenChange={(next) => !next && setRequest(null)} hideTrigger />}
    </div>
  );
}
