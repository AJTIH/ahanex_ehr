"use client";

import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { cancelPeriodSchema } from "../validations/payroll-validation";
import { cancelRunAction } from "../actions/payroll-actions";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const reasonSchema = cancelPeriodSchema.pick({ reason: true });

// "Cancel run" of ONE department's month: the month opens again and the calculated lines (and any exclusions on them) are removed; the cancel itself, who and why, is kept.
// A reason (3 to 200 characters) is required. A running job stops at its next step.
export function CancelRunDialog({ departmentId, month, monthText, disabled = false }) {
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
        await unwrapAction(cancelRunAction({ departmentId, month, reason: data.reason }));
        toast.success(`The payroll run for ${monthText} is being cancelled.`);
        onOpenChange(false);
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't cancel the payroll run", message);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" disabled={disabled}>Cancel run</Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>Cancel the payroll run for {monthText}?</DialogTitle>
            <DialogDescription>The month opens again and the calculated lines and exclusions are removed. Who cancelled it and why is kept.</DialogDescription>
          </DialogHeader>
          <Field className="gap-1" data-invalid={Boolean(errors.reason)}>
            <FieldLabel htmlFor="cancel-run-reason" className={`text-xs ${REQUIRED}`}>Reason</FieldLabel>
            <Textarea id="cancel-run-reason" rows={2} {...register("reason")} aria-invalid={Boolean(errors.reason)} />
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
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Keep the run</Button>
            <Button type="submit" variant="destructive" disabled={pending || !online}>{pending ? "Cancelling..." : "Cancel run"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
