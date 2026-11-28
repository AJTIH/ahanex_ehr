"use client";

import Link from "next/link";
import { ApplyForEmployee } from "@/features/leave-application/components/apply-for-employee";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { monthLabel } from "@/features/roster/constants/roster-text";

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dmy = (iso) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
const dateText = (iso) => `${WEEKDAY[new Date(`${iso}T00:00:00Z`).getUTCDay()]} ${dmy(iso)}`;
const daysBetween = (from, to) => Math.max(0, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000));

function Notice({ children }) {
  return <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{children}</p>;
}

// The "Not applied" screen body: the days of a page of people when they were absent and no leave was applied for, and the applications still waiting for approval
// in the same departments. `data` = leaveFollowUpService.getUnapplied; `canApply` shows HR's "Apply for them" (the server checks the right and the employee's scope);
// `openBase` is the page that shows a person's month day by day (Team attendance for a head, the Attendance report for HR); null = the viewer may open none, and the
// Emp No is plain text. Employees by Emp No only.
export function UnappliedLeaveList({ data, canApply = false, openBase, today }) {
  const waiting = data.waiting;
  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="unapplied-heading" className="flex flex-col gap-2">
        <div>
          <h2 id="unapplied-heading" className="text-base font-semibold">Absent, no leave applied for</h2>
          <p className="text-sm text-muted-foreground">
            {monthLabel(data.month)}. <span className="font-medium">A</span> can still be put right; <span className="font-medium">UA</span> (unauthorised absence) is
            what it becomes when the time to put it right has passed. Showing {data.page.pageSize} people a page.
          </p>
        </div>
        {data.people.length === 0 ? (
          <Notice>Nobody on this page was absent without leave in {monthLabel(data.month)}.</Notice>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Emp No</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>Department</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Code</TableHead>
                  <TableHead>What was recorded</TableHead>
                  {canApply && <TableHead className="text-right">Action</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.people.flatMap((person) =>
                  person.days.map((day) => (
                    <TableRow key={`${person.employmentId}-${day.date}`} data-date={day.date}>
                      <TableCell className="tabular-nums">
                        {openBase ? (
                          <Link href={`${openBase}/${person.employmentId}?month=${data.month}`} className="text-primary underline-offset-4 hover:underline" aria-label={`Open attendance of Emp No ${person.empNo}`}>
                            {person.empNo}
                          </Link>
                        ) : (
                          person.empNo
                        )}
                      </TableCell>
                      <TableCell>{person.fullName}</TableCell>
                      <TableCell>{person.departmentName}</TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">{dateText(day.date)}</TableCell>
                      <TableCell>
                        <Badge variant="outline" aria-label={day.statusLabel} title={day.statusLabel} className={day.statusCode === "UA" ? "border-transparent bg-destructive/15 text-destructive" : "border-transparent bg-muted text-muted-foreground"}>
                          {day.statusCode}
                        </Badge>
                      </TableCell>
                      <TableCell>{day.punchText}</TableCell>
                      {canApply && (
                        <TableCell className="text-right">
                          <ApplyForEmployee employee={{ employmentId: person.employmentId, empNo: person.empNo, fullName: person.fullName }} defaultFrom={day.date} label="Apply for them" size="sm" />
                        </TableCell>
                      )}
                    </TableRow>
                  )),
                )}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <section aria-labelledby="waiting-heading" className="flex flex-col gap-2">
        <div>
          <h2 id="waiting-heading" className="text-base font-semibold">Applied, waiting for approval</h2>
          <p className="text-sm text-muted-foreground">
            {waiting.total === 0 ? "Nothing is waiting in these departments." : `${waiting.total} waiting${waiting.total > waiting.items.length ? `; showing the first ${waiting.items.length}` : ""}. Decide them in the Approvals inbox.`}
          </p>
        </div>
        {waiting.items.length > 0 && (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Application</TableHead>
                  <TableHead>Emp No</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>Dates</TableHead>
                  <TableHead className="text-right">Days</TableHead>
                  <TableHead>Waiting</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {waiting.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="font-medium tabular-nums">
                      {item.requestId ? <Link href={`/approvals/${item.requestId}`} className="text-primary underline-offset-4 hover:underline">{item.applicationNo}</Link> : item.applicationNo}
                    </TableCell>
                    <TableCell className="tabular-nums">{item.empNo}</TableCell>
                    <TableCell>{item.fullName}</TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{item.from === item.to ? dmy(item.from) : `${dmy(item.from)} to ${dmy(item.to)}`}</TableCell>
                    <TableCell className="text-right tabular-nums">{item.leaveDays}</TableCell>
                    <TableCell className="min-w-48 whitespace-normal">
                      <span className="flex flex-wrap items-center gap-1">
                        <span className="text-sm">
                          {item.waiting.held ? `Stuck at ${item.waiting.stageName}` : `At ${item.waiting.stageName}`}
                          {item.waiting.openedOn ? `, ${daysBetween(item.waiting.openedOn, today)} days` : ""}
                        </span>
                        {item.overdue && <Badge variant="outline" className="border-transparent bg-destructive/15 text-destructive">Overdue</Badge>}
                      </span>
                      {item.waiting.approverNames.length > 0 && <span className="block text-xs text-muted-foreground">{item.waiting.approverNames.join(", ")}</span>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
    </div>
  );
}
