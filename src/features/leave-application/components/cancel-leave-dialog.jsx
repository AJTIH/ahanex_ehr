"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cancelLeaveAction } from "@/features/leave-application/actions/leave-application-actions";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { toast } from "sonner";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";

const MIN = 3;

// Cancels an APPROVED leave: the days go back to the balance (the ledger gets reversal rows). The employee cancels before the first day without a reason; HR
// cancels a leave that has started (or anyone's) and must say why (`reasonRequired`). The server decides again who may.
export function CancelLeaveDialog({ applicationId, applicationNo, reasonRequired = false }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [pending, startTransition] = useTransition();
  const tooShort = reasonRequired && reason.trim().length < MIN;

  function onOpenChange(next) {
    setOpen(next);
    if (!next) {
      setReason("");
      setTouched(false);
    }
  }

  function confirm() {
    setTouched(true);
    if (tooShort) return;
    startTransition(async () => {
      try {
        await unwrapAction(cancelLeaveAction(applicationId, { reason: reason.trim() }));
        toast.success(`Leave application ${applicationNo} cancelled`);
        onOpenChange(false);
        router.refresh();
      } catch (error) {
        notifyError("Couldn't cancel the leave", error?.message ?? "Something went wrong. Try again.");
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline">Cancel leave</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Cancel leave {applicationNo}</DialogTitle>
          <DialogDescription>The days go back to the leave balance. This cannot be undone; apply again if the leave is needed.</DialogDescription>
        </DialogHeader>
        <Field className="gap-1" data-invalid={touched && tooShort}>
          <FieldLabel htmlFor={`cancel-reason-${applicationId}`} className="text-xs">{reasonRequired ? "Reason" : "Reason (optional)"}</FieldLabel>
          <Textarea id={`cancel-reason-${applicationId}`} rows={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={touched && tooShort} />
          {touched && tooShort ? <FieldError>Enter the reason (at least {MIN} characters).</FieldError> : <FieldDescription className="text-xs">Kept with the application.</FieldDescription>}
        </Field>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Keep the leave</Button>
          <Button type="button" variant="destructive" onClick={confirm} disabled={pending || !online}>{pending ? "Cancelling…" : "Cancel the leave"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
