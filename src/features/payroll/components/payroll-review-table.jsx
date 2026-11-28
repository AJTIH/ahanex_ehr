"use client";

import { useState } from "react";
import { LockKeyhole } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { formatRupees } from "@/features/wage/components/format-rupees";
import { finaliseRunAction } from "../actions/payroll-actions";
import { ExcludeLineDialog, IncludeLineButton } from "./exclude-line-dialog";

export const RESTRICTED_TEXT = "Amounts hidden - you need Payroll view access";
export const FINALISE_TOOLTIP = "Available after statutory deductions are built";

const STATUS = {
  OK: { label: "OK", variant: "secondary" },
  EXCEPTION: { label: "Exception", variant: "destructive" },
  EXCLUDED: { label: "Excluded", variant: "outline" },
};

// The calculated lines of one run, by Emp No (never the internal Emp ID). The amounts are DECIMAL strings from the server, only written as rupees
// here; nothing is added up in the browser. `result` is payrollReviewService.listLines: { restricted: true } shows no amount at all.
// `canExclude` (from the server) gives the Exclude / Include buttons; the service checks the right and the period again.
export function PayrollReviewTable({ result }) {
  if (!result || result.restricted) {
    return (
      <p role="status" className="flex items-center gap-2 rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
        <LockKeyhole className="size-4" aria-hidden="true" /> {RESTRICTED_TEXT}
      </p>
    );
  }
  const rows = result.rows ?? [];
  const canExclude = Boolean(result.canExclude);
  const columns = canExclude ? 10 : 9;

  return (
    <div className="rounded-md border">
      <Table id="payroll-review-table">
        <TableHeader>
          <TableRow>
            <TableHead>Emp No</TableHead>
            <TableHead>Name</TableHead>
            <TableHead><span className="block text-right">Paid days</span></TableHead>
            <TableHead><span className="block text-right">LOP days</span></TableHead>
            <TableHead><span className="block text-right">Gross</span></TableHead>
            <TableHead className="max-sm:hidden"><span className="block text-right">Deductions</span></TableHead>
            <TableHead><span className="block text-right">Net</span></TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="max-md:hidden">Note</TableHead>
            {canExclude && <TableHead><span className="block text-right">Actions</span></TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={columns} className="h-16 text-center text-muted-foreground">No calculated lines.</TableCell>
            </TableRow>
          ) : (
            rows.map((line) => {
              const status = STATUS[line.status] ?? { label: line.status, variant: "outline" };
              const negative = String(line.net).startsWith("-");
              return (
                <TableRow key={line.id}>
                  <TableCell><span className="font-mono text-xs">{line.employeeNo}</span></TableCell>
                  <TableCell><span className="font-medium">{line.fullName}</span></TableCell>
                  <TableCell><span className="block text-right tabular-nums">{line.paidDays}</span></TableCell>
                  <TableCell><span className="block text-right tabular-nums">{line.lopDays}</span></TableCell>
                  <TableCell><span className="block text-right tabular-nums">{formatRupees(line.gross)}</span></TableCell>
                  <TableCell className="max-sm:hidden"><span className="block text-right tabular-nums">{formatRupees(line.deductions)}</span></TableCell>
                  <TableCell><span className={`block text-right tabular-nums ${negative ? "text-destructive" : ""}`}>{formatRupees(line.net)}</span></TableCell>
                  <TableCell><Badge variant={status.variant}>{status.label}</Badge></TableCell>
                  <TableCell className="max-md:hidden">
                    <span className="text-xs text-muted-foreground">{line.status === "EXCLUDED" ? line.excludeReason ?? "—" : line.note ?? "—"}</span>
                  </TableCell>
                  {canExclude && (
                    <TableCell>
                      <div className="flex justify-end">{line.status === "EXCLUDED" ? <IncludeLineButton line={line} /> : <ExcludeLineDialog line={line} />}</div>
                    </TableCell>
                  )}
                </TableRow>
              );
            })
          )}
        </TableBody>
      </Table>
    </div>
  );
}

// "Finalise": switched off until the statutory deductions are built (FINALISE_ENABLED, design 9). While off it is a disabled button with the
// reason in a tooltip (a disabled button gets no pointer events, so the tooltip sits on a focusable wrapper). The server refuses it too.
export function FinaliseRunButton({ enabled = false, departmentId, month }) {
  const online = useOnlineStatus();
  const [pending, setPending] = useState(false);

  if (!enabled) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className="inline-flex" aria-label={`Finalise: ${FINALISE_TOOLTIP}`}>
            <Button type="button" disabled>Finalise</Button>
          </span>
        </TooltipTrigger>
        <TooltipContent>{FINALISE_TOOLTIP}</TooltipContent>
      </Tooltip>
    );
  }

  async function finalise() {
    setPending(true);
    try {
      await unwrapAction(finaliseRunAction({ departmentId, month }));
      toast.success("The payroll run is finalised.");
    } catch (caught) {
      notifyError("Couldn't finalise the payroll run", caught?.message ?? "Something went wrong. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Button type="button" onClick={finalise} disabled={pending || !online}>{pending ? "Finalising..." : "Finalise"}</Button>
  );
}
