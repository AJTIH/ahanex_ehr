"use client";

import Link from "next/link";
import { useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cancelOneHourAction, withdrawOneHourAction, withdrawRegularizationAction } from "@/features/attendance-request/actions/attendance-request-actions";
import { MISSING_LABELS, STATUS_LABELS } from "@/features/attendance-request/constants/request-constants";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { toast } from "sonner";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const dmy = (iso) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
const STATUS_CLASS = {
  PENDING: "border-transparent bg-primary/15 text-primary",
  APPROVED: "border-transparent bg-chart-2/15 text-chart-2",
  REJECTED: "border-transparent bg-destructive/15 text-destructive",
  RETURNED: "border-transparent bg-destructive/15 text-destructive",
  WITHDRAWN: "border-transparent bg-muted text-muted-foreground",
  CANCELLED: "border-transparent bg-muted text-muted-foreground",
};

function StatusBadge({ status }) {
  return <Badge variant="outline" className={STATUS_CLASS[status] ?? ""}>{STATUS_LABELS[status] ?? status}</Badge>;
}

// Where a waiting request is: the step and the people it waits for. A step nobody could be found for says so (it cannot move until HR sets an approver).
function WaitingLine({ waiting }) {
  if (!waiting) return null;
  if (waiting.held) return <span className="block text-xs text-destructive">Stuck at {waiting.stageName}: nobody found to approve. Tell HR.</span>;
  return <span className="block text-xs text-muted-foreground">{waiting.approverNames.length > 0 ? `Waiting for ${waiting.approverNames.join(", ")} at ${waiting.stageName}` : `Waiting at ${waiting.stageName}`}</span>;
}

// Withdraw (a waiting request) and Cancel (an approved permission before its day). The server decides again who may.
function RowActions({ item }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();

  function run(label, action, success) {
    startTransition(async () => {
      try {
        await unwrapAction(action());
        toast.success(success);
        router.refresh();
      } catch (error) {
        notifyError(label, error?.message ?? "Something went wrong. Try again.");
      }
    });
  }

  const withdraw = item.kind === "regularization" ? withdrawRegularizationAction : withdrawOneHourAction;
  return (
    <span className="flex flex-wrap justify-end gap-2">
      {item.canWithdraw && (
        <Button type="button" size="sm" variant="outline" disabled={pending || !online} onClick={() => run("Couldn't withdraw the request", () => withdraw(item.id), `${item.label} withdrawn`)}>
          Withdraw
        </Button>
      )}
      {item.canCancel && (
        <Button type="button" size="sm" variant="outline" disabled={pending || !online} onClick={() => run("Couldn't cancel the permission", () => cancelOneHourAction(item.id, {}), `${item.label} cancelled`)}>
          Cancel
        </Button>
      )}
    </span>
  );
}

function Pager({ list, onPage }) {
  const pages = Math.max(1, Math.ceil(list.total / list.pageSize));
  if (list.total <= list.pageSize) return null;
  return (
    <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
      <span>{list.total} requests · page {list.page} of {pages}</span>
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" disabled={list.page <= 1} onClick={() => onPage(list.page - 1)}><ChevronLeft />Previous</Button>
        <Button type="button" variant="outline" size="sm" disabled={list.page >= pages} onClick={() => onPage(list.page + 1)}>Next<ChevronRight /></Button>
      </div>
    </div>
  );
}

function Empty({ children }) {
  return <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{children}</p>;
}

// The two lists of the My requests page: the employee's own missed-punch requests and one-hour permissions for a year. The year and the pages go in the address, so the
// SERVER reads one bounded page; nothing is filtered in the browser. `data` = myRequestsReadService.getMyRequests.
export function MyRequestsTable({ data }) {
  const router = useRouter();
  const pathname = usePathname();
  const currentYear = Number(data.today.slice(0, 4));

  function go({ year = data.year, regularizationPage = data.regularizations.page, permissionPage = data.permissions.page } = {}) {
    const query = new URLSearchParams();
    if (year !== currentYear) query.set("year", String(year));
    if (regularizationPage > 1) query.set("rp", String(regularizationPage));
    if (permissionPage > 1) query.set("pp", String(permissionPage));
    const text = query.toString();
    router.push(text ? `${pathname}?${text}` : pathname);
  }

  return (
    <div className="flex flex-col gap-6">
      <Field className="w-32 gap-1">
        <FieldLabel htmlFor="mr-year" className="text-xs">Year</FieldLabel>
        <Select value={String(data.year)} onValueChange={(value) => go({ year: Number(value), regularizationPage: 1, permissionPage: 1 })}>
          <SelectTrigger id="mr-year"><SelectValue /></SelectTrigger>
          <SelectContent>
            {data.years.map((year) => (
              <SelectItem key={year} value={String(year)}>{year}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <section aria-labelledby="mr-regularizations" className="flex flex-col gap-2">
        <h2 id="mr-regularizations" className="text-base font-semibold">Missed-punch requests</h2>
        {data.regularizations.items.length === 0 ? (
          <Empty>No missed-punch request in {data.year}.</Empty>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Request</TableHead>
                  <TableHead>Day</TableHead>
                  <TableHead>Missed</TableHead>
                  <TableHead>Time given</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.regularizations.items.map((item) => (
                  <TableRow key={item.id} data-request={item.label}>
                    <TableCell className="font-medium tabular-nums">
                      {item.requestId ? <Link href={`/approvals/${item.requestId}`} className="text-primary underline-offset-4 hover:underline">{item.label}</Link> : item.label}
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{dmy(item.date)}</TableCell>
                    <TableCell>{MISSING_LABELS[item.missing] ?? item.missing}</TableCell>
                    <TableCell className="tabular-nums">{[item.claimedIn && `in ${item.claimedIn}`, item.claimedOut && `out ${item.claimedOut}`].filter(Boolean).join(", ") || "—"}</TableCell>
                    <TableCell className="min-w-48 whitespace-normal">
                      <StatusBadge status={item.status} />
                      <WaitingLine waiting={item.waiting} />
                    </TableCell>
                    <TableCell className="text-right"><RowActions item={item} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <Pager list={data.regularizations} onPage={(page) => go({ regularizationPage: page })} />
      </section>

      <section aria-labelledby="mr-permissions" className="flex flex-col gap-2">
        <h2 id="mr-permissions" className="text-base font-semibold">One-hour requests</h2>
        {data.permissions.items.length === 0 ? (
          <Empty>No one-hour request in {data.year}.</Empty>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Request</TableHead>
                  <TableHead>Day</TableHead>
                  <TableHead>Permitted hour</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.permissions.items.map((item) => (
                  <TableRow key={item.id} data-request={item.label}>
                    <TableCell className="font-medium tabular-nums">
                      {item.requestId ? <Link href={`/approvals/${item.requestId}`} className="text-primary underline-offset-4 hover:underline">{item.label}</Link> : item.label}
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{dmy(item.date)}</TableCell>
                    <TableCell className="tabular-nums">{item.permittedFrom} to {item.permittedTo}</TableCell>
                    <TableCell className="min-w-48 whitespace-normal">
                      <StatusBadge status={item.status} />
                      <WaitingLine waiting={item.waiting} />
                    </TableCell>
                    <TableCell className="text-right"><RowActions item={item} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <Pager list={data.permissions} onPage={(page) => go({ permissionPage: page })} />
      </section>
    </div>
  );
}
