"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Send } from "lucide-react";
import { toast } from "sonner";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { confirmProbationAction } from "../actions/probation-actions";
import { ProbationSendDialog } from "./probation-send-dialog";

// Confirm at once, for when "Approval required" is switched off for Probation confirmation. (With approval required the sender only sends the
// request, see ProbationSendDialog: the approval authority decides the date.)
function ConfirmDialog({ row, onClose }) {
  const router = useRouter();
  const [confirmedOn, setConfirmedOn] = useState(row.probation_ends_on);
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  function submit(event) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(confirmProbationAction(row.id, { confirmedOn }));
        toast.success(`${row.full_name} is confirmed.`);
        onClose();
        router.refresh();
      } catch (caught) {
        const message = caught?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't confirm", message);
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Confirm employee</DialogTitle>
            <DialogDescription>
              Probation of {row.full_name} (Emp No {row.employee_no}). Approval is switched off for probation confirmation, so the employee is confirmed at once.
            </DialogDescription>
          </DialogHeader>
          <Field className="gap-1">
            <FieldLabel htmlFor="confirm-on" className="text-xs">Confirmed on</FieldLabel>
            <Input id="confirm-on" type="date" value={confirmedOn} min={row.probation_started_on} onChange={(event) => setConfirmedOn(event.target.value)} required />
            <FieldDescription className="text-xs">The probation ends on {row.probation_ends_on}. After confirmation the probation can no longer change.</FieldDescription>
          </Field>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={pending || !confirmedOn}>
              <Send />
              Confirm
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// The Probation confirmation tab: probations ending within the review days, or already over. `requests` maps employee id -> the open approval request.
export function ProbationConfirmationsTable({ items, requests, canEdit, approvalRequired, emptyMessage = "No probation is due for confirmation." }) {
  const [target, setTarget] = useState(null);

  return (
    <div id="renewals-table" className="rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Emp No</TableHead>
            <TableHead>Name</TableHead>
            <TableHead className="max-md:hidden">Department</TableHead>
            <TableHead className="max-lg:hidden">Started on</TableHead>
            <TableHead>Ends on</TableHead>
            <TableHead>Days left</TableHead>
            <TableHead className="text-right">Confirmation</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.length === 0 ? (
            <TableRow>
              <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">{emptyMessage}</TableCell>
            </TableRow>
          ) : (
            items.map((row) => {
              const request = requests[row.id];
              return (
                <TableRow key={row.id}>
                  <TableCell className="font-mono text-xs">{row.employee_no}</TableCell>
                  <TableCell className="font-medium">{row.full_name}</TableCell>
                  <TableCell className="max-md:hidden">{row.department_name ?? "—"}</TableCell>
                  <TableCell className="font-mono text-xs max-lg:hidden">{row.probation_started_on}</TableCell>
                  <TableCell className="font-mono text-xs">{row.probation_ends_on}{Number(row.extension_days) ? ` (+${row.extension_days} d)` : ""}</TableCell>
                  <TableCell>
                    {row.daysLeft < 0 ? (
                      <Badge variant="outline" className="border-transparent bg-destructive/15 text-destructive">{-row.daysLeft} days overdue</Badge>
                    ) : (
                      <Badge variant="outline" className="border-transparent bg-muted text-foreground">{row.daysLeft === 0 ? "Ends today" : `${row.daysLeft} days`}</Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-2">
                      {request ? (
                        <Badge variant="outline" className="border-transparent bg-chart-4/15 text-chart-4">Waiting for approval · request {request.requestNo}</Badge>
                      ) : canEdit ? (
                        <Button type="button" size="sm" onClick={() => setTarget(row)}>
                          <Send />
                          {approvalRequired ? "Send for approval" : "Confirm"}
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">View only</span>
                      )}
                      <Button asChild variant="ghost" size="icon-sm" aria-label={`Open ${row.full_name}`}>
                        <Link href={`/hr/employees/${row.id}/edit#probation`}>
                          <Pencil />
                        </Link>
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </Table>
      {target && approvalRequired && (
        <ProbationSendDialog
          key={target.id}
          employeeId={target.id}
          employee={{ name: target.full_name, empNo: target.employee_no }}
          facts={{ startedOn: target.probation_started_on, endsOn: target.probation_ends_on, extensionDays: target.extension_days }}
          onClose={() => setTarget(null)}
        />
      )}
      {target && !approvalRequired && <ConfirmDialog key={target.id} row={target} onClose={() => setTarget(null)} />}
    </div>
  );
}
