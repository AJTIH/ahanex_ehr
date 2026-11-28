"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { startRunAction } from "../actions/payroll-actions";

// "Start run" for ONE department and month: a confirmation. The server re-runs the pre-check inside the lock's transaction; when something blocks now,
// nothing is locked and the dialog lists what blocks (periodId null). `disabled` comes from the screen (a blocker, no PAYROLL.RUN right, a month that has not ended).
export function StartRunDialog({ departmentId, month, monthText, departmentName, disabled = false }) {
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  const [blockers, setBlockers] = useState([]);

  function onOpenChange(next) {
    setOpen(next);
    if (!next) {
      setError(null);
      setBlockers([]);
    }
  }

  async function confirm(event) {
    event.preventDefault(); // keep the dialog open until the server has answered
    setError(null);
    setBlockers([]);
    setPending(true);
    try {
      const result = await unwrapAction(startRunAction({ departmentId, month }));
      if (!result?.periodId) {
        setBlockers(result?.blockers ?? []);
        setError("The run did not start: something still blocks it.");
        return;
      }
      setOpen(false);
      toast.success(`Payroll for ${monthText} is locked and calculating.`);
    } catch (caught) {
      const message = caught?.message ?? "Something went wrong. Try again.";
      setError(message);
      notifyError("Couldn't start the payroll run", message);
    } finally {
      setPending(false);
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogTrigger asChild>
        <Button type="button" disabled={disabled}>Start run</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Start the payroll run for {monthText}?</AlertDialogTitle>
          <AlertDialogDescription>
            {departmentName ? `${departmentName}: ` : ""}the month is locked for this department. Attendance, leave, roster and wage changes dated inside it, for the people this department pays, are refused until the run is cancelled.
            The calculation runs in the background.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {blockers.length > 0 && (
          <ul className="flex flex-col gap-1 text-sm" aria-label="What blocks the run">
            {blockers.map((blocker) => (
              <li key={blocker.code} className="flex items-center justify-between gap-2">
                <Link href={blocker.href} className="underline-offset-4 hover:underline">{blocker.label}</Link>
                <Badge variant="destructive">{blocker.count}</Badge>
              </li>
            ))}
          </ul>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!online && <p className="text-xs text-muted-foreground">You are offline. Starting a payroll run needs a connection.</p>}
        <AlertDialogFooter>
          <AlertDialogCancel>Close</AlertDialogCancel>
          <AlertDialogAction onClick={confirm} disabled={pending || !online}>{pending ? "Starting..." : "Start run"}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
