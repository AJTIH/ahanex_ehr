"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { cancelScheduledTermAction } from "../actions/employee-actions";

// What the Renewals list shows for a term that has an approval saved to run on its start date.
// `scheduled` is one value of scheduledTermService.listForTerms(); `canCancel` is the Renewal Edit right.
// PENDING: "Scheduled for <date>" with who approved it and a Cancel button. FAILED: the system's reason, in red.
// A PENDING row nothing will run (the switch is off, or its start date has passed) says so and points to the manual route.
// `autoRenewEnabled` and `today` (campus YYYY-MM-DD) come from the page.
export function ScheduledTermLabel({ scheduled, canCancel, autoRenewEnabled = true, today = null }) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  if (!scheduled) return null;
  if (scheduled.status === "FAILED") {
    return <span className="text-xs text-destructive">Failed: {scheduled.reason ?? "the system could not do it"}</span>;
  }
  if (scheduled.status !== "PENDING") return null;

  function cancel() {
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(cancelScheduledTermAction(scheduled.id));
        setConfirmOpen(false); // the page refreshes and the row shows the normal decision button again
      } catch (caught) {
        const message = caught?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't cancel the scheduled term", message);
      }
    });
  }

  const switchOff = !autoRenewEnabled;
  const datePassed = autoRenewEnabled && Boolean(today) && scheduled.termStart <= today;

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <span className="text-xs text-muted-foreground">
        Scheduled for {scheduled.termStart}
        {scheduled.approvedByName ? ` · approved by ${scheduled.approvedByName}` : ""}
      </span>
      {switchOff && (
        <span role="status" className="text-xs text-destructive">
          Not carried out yet: automatic renewal is switched off. Cancel this and approve the next term by hand.
        </span>
      )}
      {datePassed && (
        <span role="status" className="text-xs text-destructive">
          Not carried out yet: its start date has passed and the worker has not run it. Cancel this and approve the next term by hand.
        </span>
      )}
      {canCancel && (
        <>
          <Button type="button" size="sm" variant="outline" onClick={() => setConfirmOpen(true)}>Cancel</Button>
          <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Cancel the scheduled term?</AlertDialogTitle>
                <AlertDialogDescription>
                  The term will not be renewed on {scheduled.termStart}. It stays on this list until someone approves the next term again.
                </AlertDialogDescription>
              </AlertDialogHeader>
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              <AlertDialogFooter>
                <AlertDialogCancel disabled={pending}>Keep it</AlertDialogCancel>
                <AlertDialogAction
                  disabled={pending}
                  onClick={(event) => {
                    event.preventDefault(); // stay open until the server answers
                    cancel();
                  }}
                >
                  {pending ? "Cancelling..." : "Cancel the schedule"}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
    </div>
  );
}
