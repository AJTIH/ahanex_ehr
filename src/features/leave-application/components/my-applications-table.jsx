"use client";

import { useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { withdrawLeaveAction } from "@/features/leave-application/actions/leave-application-actions";
import { CancelLeaveDialog } from "@/features/leave-application/components/cancel-leave-dialog";
import { LeaveFlagBadges, LeaveStatusBadge, dateRange } from "@/features/leave-application/components/leave-status-badge";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { toast } from "sonner";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

function WithdrawButton({ item }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  function withdraw() {
    startTransition(async () => {
      try {
        await unwrapAction(withdrawLeaveAction(item.id));
        toast.success(`Leave application ${item.applicationNo} withdrawn`);
        router.refresh();
      } catch (error) {
        notifyError("Couldn't withdraw the application", error?.message ?? "Something went wrong. Try again.");
      }
    });
  }
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" disabled={pending}>Withdraw</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Withdraw {item.applicationNo}?</AlertDialogTitle>
          <AlertDialogDescription>The request is taken back from the approvers and the days are free again. You can apply again.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction onClick={withdraw} disabled={!online}>Withdraw</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// My applications: the year, the list (25 a page) and the actions of each (withdraw while waiting, cancel before the first day). `data` is the My leave
// read: { items, total, page, pageSize, year, years }.
export function MyApplicationsTable({ data }) {
  const router = useRouter();
  const pathname = usePathname();
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const go = (year, page) => {
    const query = new URLSearchParams();
    if (year) query.set("year", String(year));
    if (page > 1) query.set("page", String(page));
    const text = query.toString();
    router.push(text ? `${pathname}?${text}` : pathname);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-end justify-between gap-3">
        <div className="flex flex-col">
          <h2 className="font-heading text-lg font-semibold">My applications</h2>
          <p className="text-xs text-muted-foreground">{data.total} in {data.year}</p>
        </div>
        <Field className="w-32 gap-1">
          <FieldLabel htmlFor="my-leave-year" className="text-xs">Year</FieldLabel>
          <Select value={String(data.year)} onValueChange={(value) => go(Number(value), 1)}>
            <SelectTrigger id="my-leave-year"><SelectValue /></SelectTrigger>
            <SelectContent>
              {data.years.map((y) => (
                <SelectItem key={y} value={String(y)}>{y}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      {data.items.length === 0 ? (
        <p className="rounded-2xl border border-dashed px-4 py-12 text-center text-sm text-muted-foreground">No leave application in {data.year}.</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border bg-card shadow-xs">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow>
                <TableHead>Application</TableHead>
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
                <TableRow key={item.id} className="hover:bg-muted/30">
                  <TableCell className="font-medium tabular-nums">
                    {item.requestId ? <Link href={`/approvals/${item.requestId}`} className="text-primary underline-offset-4 hover:underline">{item.applicationNo}</Link> : item.applicationNo}
                  </TableCell>
                  <TableCell><span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs">{item.leaveTypeCode}</span></TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">{dateRange(item.from, item.to)}</TableCell>
                  <TableCell className="text-right tabular-nums">{item.leaveDays}</TableCell>
                  <TableCell><LeaveStatusBadge status={item.status} /></TableCell>
                  <TableCell><LeaveFlagBadges flags={item.flags} />{item.debitFailed && <span className="block text-xs text-muted-foreground">Approved. HR is finishing the balance.</span>}</TableCell>
                  <TableCell className="text-right">
                    <span className="inline-flex gap-2">
                      {item.canWithdraw && <WithdrawButton item={item} />}
                      {item.canCancel && <CancelLeaveDialog applicationId={item.id} applicationNo={item.applicationNo} />}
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
            <Button type="button" variant="outline" size="sm" disabled={data.page <= 1} onClick={() => go(data.year, data.page - 1)}><ChevronLeft />Previous</Button>
            <Button type="button" variant="outline" size="sm" disabled={data.page >= pages} onClick={() => go(data.year, data.page + 1)}>Next<ChevronRight /></Button>
          </div>
        </div>
      )}
    </div>
  );
}
