"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ban } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { cancelVisitAction } from "../actions/visit-actions";
import { PAYMENT_MODES } from "../constants/visit-constants";

// Cancel a booked visit. Its token or time slot is free again at once. When money was taken it must go back: the dialog asks how, and only a
// user with the refund right can finish (the server checks again). Only the consultation receipt goes back: the registration fee and the
// patient number stay. `visit`: { id, visitNo, refundable, registrationFee }.
// With `open` and `onOpenChange` the parent controls the dialog (a row menu opens it) and no button is drawn.
export function CancelVisitDialog({ visit, canRefund, open: controlledOpen, onOpenChange }) {
  const router = useRouter();
  const [ownOpen, setOwnOpen] = useState(false);
  const controlled = controlledOpen !== undefined;
  const open = controlled ? controlledOpen : ownOpen;
  const setOpen = controlled ? onOpenChange : setOwnOpen;
  const [reason, setReason] = useState("");
  const [mode, setMode] = useState("CASH");
  const [reference, setReference] = useState("");
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();
  const paid = Number(visit.refundable) > 0;
  const needsRefundRight = paid && !canRefund;

  function submit(event) {
    event.preventDefault();
    if (reason.trim().length < 3) {
      setError("Give a reason for the cancellation.");
      return;
    }
    if (paid && PAYMENT_MODES[mode].needsReference && !reference.trim()) {
      setError("Enter the transaction or approval number.");
      return;
    }
    setError(null);
    startTransition(async () => {
      try {
        const result = await unwrapAction(cancelVisitAction(visit.id, { reason: reason.trim(), refund: paid ? { mode, reference: reference.trim() || null } : null }));
        setOpen(false);
        toast.success("Visit cancelled", { description: `${visit.visitNo} is cancelled and its place is free again.${result.refund ? ` Refund ${result.refund.refundNo}: ${formatRupees(result.refund.amount)}.` : ""}` });
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't cancel the visit", message);
      }
    });
  }

  return (
    <>
      {!controlled && (
        <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)} aria-label={`Cancel visit ${visit.visitNo}`}>
          <Ban /> Cancel
        </Button>
      )}
      <AlertDialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
        <AlertDialogContent>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <AlertDialogHeader>
              <AlertDialogTitle>Cancel visit {visit.visitNo}?</AlertDialogTitle>
              <AlertDialogDescription>The token or time slot becomes free for another patient. The visit stays on the record as cancelled. The patient stays registered and keeps their patient number.</AlertDialogDescription>
            </AlertDialogHeader>

            <Field className="gap-1" data-invalid={Boolean(error) && reason.trim().length < 3}>
              <FieldLabel htmlFor="cancel-reason" className="text-xs">Reason</FieldLabel>
              <Textarea id="cancel-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={250} rows={3} />
            </Field>

            {Number(visit.registrationFee) > 0 && (
              <p className="text-xs text-muted-foreground">The registration fee ({formatRupees(visit.registrationFee)}) is not refunded: it belongs to the patient&apos;s registration.</p>
            )}

            {paid && (
              <div className="flex flex-col gap-3 rounded-md border bg-muted/30 p-3">
                <p className="text-sm">
                  <span className="font-medium">{formatRupees(visit.refundable)}</span> of the consultation was received and goes back to the patient.
                </p>
                {needsRefundRight ? (
                  <p role="alert" className="text-sm text-destructive">Giving money back needs the refund right. Ask an administrator to cancel this visit.</p>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field className="gap-1">
                      <FieldLabel htmlFor="refund-mode" className="text-xs">Returned by</FieldLabel>
                      <Select value={mode} onValueChange={setMode}>
                        <SelectTrigger id="refund-mode" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {Object.values(PAYMENT_MODES).map((m) => (
                            <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    {PAYMENT_MODES[mode].needsReference && (
                      <Field className="gap-1">
                        <FieldLabel htmlFor="refund-ref" className="text-xs">{PAYMENT_MODES[mode].referenceLabel}</FieldLabel>
                        <Input id="refund-ref" value={reference} maxLength={40} autoComplete="off" onChange={(e) => setReference(e.target.value)} />
                      </Field>
                    )}
                    <FieldDescription className="text-xs sm:col-span-2">Only the consultation amount is returned.</FieldDescription>
                  </div>
                )}
              </div>
            )}

            {error && <FieldError className="text-xs">{error}</FieldError>}
            <AlertDialogFooter>
              <AlertDialogCancel type="button" disabled={pending}>Keep the visit</AlertDialogCancel>
              <Button type="submit" variant="destructive" disabled={pending || needsRefundRight}>
                {pending ? "Cancelling..." : "Cancel visit"}
              </Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
