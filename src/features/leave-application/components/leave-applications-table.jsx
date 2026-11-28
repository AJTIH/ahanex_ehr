"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { CancelLeaveDialog } from "@/features/leave-application/components/cancel-leave-dialog";
import { LeaveApplicationsFilters } from "@/features/leave-application/components/leave-applications-filters";
import { LeaveFlagBadges, LeaveStatusBadge, dateRange } from "@/features/leave-application/components/leave-status-badge";
import { RemindButton } from "@/features/leave-application/components/remind-button";
import { leaveListHref } from "@/features/leave-application/lib/leave-list-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const dmy = (iso) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
const daysBetween = (from, to) => Math.max(0, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000));

// Where a waiting application is: the step, the people it waits for and since when. A step with nobody assigned says so (it cannot move until an administrator
// sets an approver in Approvals).
function WaitingLine({ waiting, today }) {
  const since = waiting.openedOn ? ` since ${dmy(waiting.openedOn)} (${daysBetween(waiting.openedOn, today)} days)` : "";
  if (waiting.held) return <span className="block text-xs text-destructive">Stuck at {waiting.stageName}: nobody found to approve{since}</span>;
  const names = waiting.approverNames.length > 0 ? `Waiting for ${waiting.approverNames.join(", ")} at ${waiting.stageName}` : `Waiting at ${waiting.stageName}`;
  return <span className="block text-xs text-muted-foreground">{names}{since}</span>;
}

// The Applications list of HR: the filters (see LeaveApplicationsFilters) go in the URL, so the SERVER runs the scoped, bounded query; nothing is filtered in the
// browser. `data` = leaveApplicationReadService.listApplications; `selected` = the filters the page resolved; `canCancelAny` shows HR's Cancel button on an
// approved leave (the server checks the right again). An overdue application shows the Overdue badge and a Remind button.
export function LeaveApplicationsTable({ data, selected, canCancelAny = false }) {
  const router = useRouter();
  const pathname = usePathname();
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const toPage = (page) => router.push(leaveListHref(pathname, selected, data.years[1], page));

  return (
    <div className="flex flex-col gap-3">
      <LeaveApplicationsFilters data={data} selected={selected} />

      {data.items.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">No leave application matches.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Application</TableHead>
                <TableHead>Emp No</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Department</TableHead>
                <TableHead>Leave</TableHead>
                <TableHead>Dates</TableHead>
                <TableHead className="text-right">Days</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Notes</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="font-medium tabular-nums">
                    {item.requestId ? <Link href={`/approvals/${item.requestId}`} className="text-primary underline-offset-4 hover:underline">{item.applicationNo}</Link> : item.applicationNo}
                  </TableCell>
                  <TableCell className="tabular-nums">{item.empNo}</TableCell>
                  <TableCell>{item.fullName}</TableCell>
                  <TableCell>{item.departmentName}</TableCell>
                  <TableCell>{item.leaveTypeCode}</TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">{dateRange(item.from, item.to)}</TableCell>
                  <TableCell className="text-right tabular-nums">{item.leaveDays}</TableCell>
                  <TableCell className="min-w-48 whitespace-normal">
                    <span className="flex flex-wrap items-center gap-1">
                      <LeaveStatusBadge status={item.status} />
                      {item.overdue && <Badge variant="outline" className="border-transparent bg-destructive/15 text-destructive">Overdue</Badge>}
                    </span>
                    {item.waiting && <WaitingLine waiting={item.waiting} today={data.today} />}
                  </TableCell>
                  <TableCell><LeaveFlagBadges flags={item.flags} />{item.debitFailed && <span className="block text-xs text-destructive">Approved, but not yet taken off the balance (see Approval failures)</span>}</TableCell>
                  <TableCell className="text-right">
                    <span className="flex flex-wrap justify-end gap-2">
                      {item.overdue && item.waiting && !item.waiting.held && <RemindButton applicationId={item.id} applicationNo={item.applicationNo} />}
                      {canCancelAny && (item.status === "APPROVED" || item.debitFailed) && <CancelLeaveDialog applicationId={item.id} applicationNo={item.applicationNo} reasonRequired />}
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {data.total > data.pageSize && (
        <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
          <span>{data.total} applications · page {data.page} of {pages}</span>
          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" disabled={data.page <= 1} onClick={() => toPage(data.page - 1)}><ChevronLeft />Previous</Button>
            <Button type="button" variant="outline" size="sm" disabled={data.page >= pages} onClick={() => toPage(data.page + 1)}>Next<ChevronRight /></Button>
          </div>
        </div>
      )}
    </div>
  );
}
