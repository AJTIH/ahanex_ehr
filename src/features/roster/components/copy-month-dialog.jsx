"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { copyPreviousMonthAction } from "@/features/roster/actions/roster-actions";
import { monthLabel } from "@/features/roster/constants/roster-text";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

// "Copy from previous month" (render it only while it is open): asks the server what a copy WOULD do (a dry run, nothing is written), shows the counts, and only on
// Confirm writes. It fills empty cells only and never replaces a cell that already has a duty code.
export function CopyMonthDialog({ open, onOpenChange, departmentId, month }) {
  const online = useOnlineStatus();
  const [preview, setPreview] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [busy, setBusy] = useState(false);

  // Mounted only while open (the period bar renders it conditionally), so every opening starts with no preview.
  useEffect(() => {
    let cancelled = false;
    unwrapAction(copyPreviousMonthAction({ departmentId, month, dryRun: true }))
      .then((result) => !cancelled && setPreview(result))
      .catch((error) => !cancelled && setLoadError(error?.message ?? "Something went wrong. Try again."));
    return () => {
      cancelled = true;
    };
  }, [departmentId, month]);

  async function confirm() {
    setBusy(true);
    try {
      const result = await unwrapAction(copyPreviousMonthAction({ departmentId, month, dryRun: false }));
      toast.success(`${result.filled} cells filled from ${monthLabel(result.sourceMonth)}`);
      onOpenChange(false);
    } catch (error) {
      notifyError("Couldn't copy the previous month", error?.message);
    } finally {
      setBusy(false);
    }
  }

  const skipped = preview?.skipped;
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Copy from previous month</DialogTitle>
          <DialogDescription>
            Fills the empty cells of {monthLabel(month)} with the duty codes of the same weekday in the previous month. Cells that already have a code are never changed.
          </DialogDescription>
        </DialogHeader>

        <div role="status" aria-live="polite" className="text-sm">
          {loadError ? (
            <p className="text-destructive">{loadError}</p>
          ) : !preview ? (
            <p className="text-muted-foreground">Checking the previous month...</p>
          ) : (
            <div className="flex flex-col gap-1">
              <p>
                Fills <strong>{preview.filled}</strong> empty cells from {monthLabel(preview.sourceMonth)}.
              </p>
              <p className="text-muted-foreground">
                Skipped: {skipped.alreadyFilled} already filled, {skipped.notInDepartment} not in this department on that day, {skipped.shiftNotAllowed} duty code no longer allowed, {skipped.noSource} nothing to copy.
              </p>
            </div>
          )}
        </div>

        {!online && (
          <p role="status" className="text-sm text-muted-foreground">
            You&apos;re offline — this action requires a connection.
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" disabled={busy || !online || !preview || preview.filled === 0} onClick={confirm}>
            {busy ? "Copying..." : "Copy"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
