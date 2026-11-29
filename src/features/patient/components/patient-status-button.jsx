"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { UserCheck, UserX } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { setPatientActiveAction } from "../actions/patient-actions";

// Deactivate (a reason is required and goes to the audit trail) or reactivate. A patient is never deleted.
export function PatientStatusButton({ patientId, uhid, isActive }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  function submit(event) {
    event.preventDefault();
    if (isActive && reason.trim().length < 3) {
      setError("Give a reason for deactivating the patient.");
      return;
    }
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(setPatientActiveAction(patientId, { isActive: !isActive, reason: isActive ? reason.trim() : null }));
        setOpen(false);
        setReason("");
        toast.success(isActive ? "Patient deactivated" : "Patient reactivated", { description: `${uhid} is now ${isActive ? "inactive" : "active"}.` });
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError(isActive ? "Couldn't deactivate patient" : "Couldn't reactivate patient", message);
      }
    });
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        {isActive ? <UserX /> : <UserCheck />}
        {isActive ? "Deactivate" : "Reactivate"}
      </Button>
      <AlertDialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
        <AlertDialogContent>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <AlertDialogHeader>
              <AlertDialogTitle>{isActive ? `Deactivate ${uhid}?` : `Reactivate ${uhid}?`}</AlertDialogTitle>
              <AlertDialogDescription>
                {isActive
                  ? "The record and its history are kept. An inactive patient is hidden from the default list."
                  : "The patient will appear in the active list again."}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {isActive && (
              <Field className="gap-1" data-invalid={Boolean(error)}>
                <FieldLabel htmlFor="deactivate-reason" className="text-xs">Reason</FieldLabel>
                <Textarea id="deactivate-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={250} rows={3} aria-invalid={Boolean(error)} />
              </Field>
            )}
            {error && <FieldError className="text-xs">{error}</FieldError>}
            <AlertDialogFooter>
              <AlertDialogCancel type="button" disabled={pending}>Cancel</AlertDialogCancel>
              <Button type="submit" variant={isActive ? "destructive" : "default"} disabled={pending}>
                {pending ? "Saving..." : isActive ? "Deactivate" : "Reactivate"}
              </Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
