"use client";

import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

// Confirms the publish of one department-month. Presentational: the period bar owns the call. Publishing makes the month the
// roster that leave and attendance read; days can still be changed (with a history row) until the month locks.
export function PublishDialog({ open, onOpenChange, monthText, departmentName, lockAtText, busy = false, offline = false, onConfirm }) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Publish {monthText}?</AlertDialogTitle>
          <AlertDialogDescription>
            {departmentName}&apos;s roster for {monthText} becomes the published roster that leave and attendance read. You can still change a day until the month locks on {lockAtText}; every change after publishing is kept in the history.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {offline && (
          <p role="status" className="text-sm text-muted-foreground">
            You&apos;re offline — this action requires a connection.
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <Button type="button" disabled={busy || offline} onClick={onConfirm}>
            {busy ? "Publishing..." : "Publish"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
