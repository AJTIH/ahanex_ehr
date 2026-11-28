"use client";

import { useState } from "react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { voidPayLineAction } from "../actions/wage-actions";

// "Void": the latest line of a head was entered by mistake. Its amount and dates stay in the history but it no longer counts. The dialog stays open
// with the server's message when the void is refused.
export function VoidPayLineDialog({ line }) {
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);

  async function confirm(event) {
    event.preventDefault(); // keep the dialog open until the server has answered
    setError(null);
    setPending(true);
    try {
      await unwrapAction(voidPayLineAction(line.id));
      setOpen(false);
      toast.success(`The ${line.headName} line is voided.`);
    } catch (caught) {
      const message = caught?.message ?? "Something went wrong. Try again.";
      setError(message);
      notifyError("Couldn't void the pay line", message);
    } finally {
      setPending(false);
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <Button type="button" size="sm" variant="ghost" aria-label={`Void ${line.headName}`}>Void</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Void {line.headName}?</AlertDialogTitle>
          <AlertDialogDescription>Mark this line as entered by mistake? Its amount stays in the history but no longer counts. If it replaced an earlier line, that line starts counting again.</AlertDialogDescription>
        </AlertDialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!online && <p className="text-xs text-muted-foreground">You are offline. Voiding a pay line needs a connection.</p>}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={confirm} disabled={pending || !online}>{pending ? "Voiding..." : "Void pay line"}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
