"use client";

import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { excludeLineSchema } from "../validations/payroll-validation";
import { excludeLineAction, includeLineAction } from "../actions/payroll-actions";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const reasonSchema = excludeLineSchema.pick({ reason: true });

// "Exclude": this employee is not paid in this run (owner's answer, design 9). A reason (3 to 200 characters) is required and kept with the run.
// `line` is a row of payrollReviewService.listLines (Emp No only).
export function ExcludeLineDialog({ line }) {
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm({ resolver: zodResolver(reasonSchema), defaultValues: { reason: "" } });

  function onOpenChange(next) {
    setOpen(next);
    if (!next) {
      reset();
      setSubmitError(null);
    }
  }

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        await unwrapAction(excludeLineAction({ lineId: line.id, reason: data.reason }));
        toast.success(`Emp No ${line.employeeNo} is excluded from this run.`);
        onOpenChange(false);
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't exclude the employee", message);
      }
    });
  }

  const id = `exclude-reason-${line.id}`;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" aria-label={`Exclude Emp No ${line.employeeNo}`}>Exclude</Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>Exclude Emp No {line.employeeNo}</DialogTitle>
            <DialogDescription>{line.fullName} is not paid in this run. The exclusion and its reason are kept with the run.</DialogDescription>
          </DialogHeader>
          <Field className="gap-1" data-invalid={Boolean(errors.reason)}>
            <FieldLabel htmlFor={id} className={`text-xs ${REQUIRED}`}>Reason</FieldLabel>
            <Textarea id={id} rows={2} {...register("reason")} aria-invalid={Boolean(errors.reason)} />
            <FieldDescription className="text-xs">3 to 200 characters.</FieldDescription>
            <FieldError className="text-xs" errors={[errors.reason]} />
          </Field>
          {submitError && <FieldError className="text-xs" errors={[{ message: submitError }]} />}
          {!online && (
            <p role="status" className="text-sm text-muted-foreground">
              You&apos;re offline — this action requires a connection.
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={pending || !online}>{pending ? "Saving..." : "Exclude"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// "Include": an excluded employee is part of the run again. A confirmation; no reason.
export function IncludeLineButton({ line }) {
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);

  async function confirm(event) {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      await unwrapAction(includeLineAction({ lineId: line.id }));
      setOpen(false);
      toast.success(`Emp No ${line.employeeNo} is included in this run again.`);
    } catch (caught) {
      const message = caught?.message ?? "Something went wrong. Try again.";
      setError(message);
      notifyError("Couldn't include the employee", message);
    } finally {
      setPending(false);
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <Button type="button" size="sm" variant="ghost" aria-label={`Include Emp No ${line.employeeNo}`}>Include</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Include Emp No {line.employeeNo} again?</AlertDialogTitle>
          <AlertDialogDescription>{line.fullName} is paid in this run again.</AlertDialogDescription>
        </AlertDialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!online && <p className="text-xs text-muted-foreground">You are offline. This needs a connection.</p>}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={confirm} disabled={pending || !online}>{pending ? "Saving..." : "Include"}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
