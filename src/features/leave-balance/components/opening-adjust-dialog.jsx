"use client";

import { useState, useTransition } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { openingBalanceSchema, adjustSchema } from "@/features/leave-balance/validations/leave-ledger-validation";
import { openingBalanceAction, adjustAction } from "@/features/leave-balance/actions/leave-ledger-actions";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";

const MODES = {
  opening: {
    trigger: "Opening balance",
    title: "Opening balance",
    description: "The balance this employee already had of one leave type before the credits started. Only one opening balance can be recorded for each leave type; use an adjustment to correct it later.",
    schema: openingBalanceSchema,
    daysLabel: "Days",
    daysHint: "More than 0, with at most one decimal (for example 6.5).",
    dateLabel: "Date of the balance",
    entity: "opening balance",
    submit: "Save opening balance",
    failure: "Couldn't save the opening balance",
    action: openingBalanceAction,
  },
  adjust: {
    trigger: "Adjust",
    title: "Adjust the balance",
    description: "A correction of one leave type, added to or taken from the balance. It is kept in the ledger with your reason; nothing is overwritten.",
    schema: adjustSchema,
    daysLabel: "Days (use a minus sign to remove)",
    daysHint: "For example 2 to add two days or -1.5 to remove one and a half. One decimal at most.",
    dateLabel: "Date of the adjustment",
    entity: "adjustment",
    submit: "Save adjustment",
    failure: "Couldn't save the adjustment",
    action: adjustAction,
  },
};

// One dialog for HR's two manual ledger entries: the opening balance (positive days, one per leave type) and an adjustment (signed days).
// `leaveTypes` are the types the employee's category allows ({ leaveTypeId, code, name }). The days travel as text and the reason is
// required (3 to 200 characters); the rules are the ledger service's own (validations/leave-ledger-validation.js), repeated by the server.
// The page shows the trigger only to a user who holds HR.LEAVE.ADJUST campus-wide; the service decides again.
export function OpeningAdjustDialog({ mode, employmentId, leaveTypes, today }) {
  const config = MODES[mode];
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const {
    register,
    handleSubmit,
    control,
    reset,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(config.schema),
    defaultValues: { leaveTypeId: "", days: "", effectiveOn: today ?? "", note: "" },
  });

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
        await unwrapAction(config.action(employmentId, { leaveTypeId: data.leaveTypeId, days: data.days, effectiveOn: data.effectiveOn, note: data.note }));
        notifySaved({ entity: config.entity });
        onOpenChange(false);
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError(config.failure, message);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline">{config.trigger}</Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>{config.title}</DialogTitle>
            <DialogDescription>{config.description}</DialogDescription>
          </DialogHeader>

          <Controller
            control={control}
            name="leaveTypeId"
            render={({ field }) => (
              <Field className="gap-1" data-invalid={Boolean(errors.leaveTypeId)}>
                <FieldLabel htmlFor={`${mode}-type`} className={`text-xs ${REQUIRED}`}>Leave type</FieldLabel>
                <Select value={field.value === "" ? undefined : String(field.value)} onValueChange={field.onChange}>
                  <SelectTrigger id={`${mode}-type`} className="w-full" aria-invalid={Boolean(errors.leaveTypeId)}>
                    <SelectValue placeholder="Choose a leave type" />
                  </SelectTrigger>
                  <SelectContent>
                    {leaveTypes.map((type) => (
                      <SelectItem key={type.leaveTypeId} value={String(type.leaveTypeId)}>{type.code} - {type.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError className="text-xs" errors={[errors.leaveTypeId]} />
              </Field>
            )}
          />

          <Field className="gap-1" data-invalid={Boolean(errors.days)}>
            <FieldLabel htmlFor={`${mode}-days`} className={`text-xs ${REQUIRED}`}>{config.daysLabel}</FieldLabel>
            <Input id={`${mode}-days`} type="text" inputMode="decimal" autoComplete="off" {...register("days")} aria-invalid={Boolean(errors.days)} />
            <FieldDescription className="text-xs">{config.daysHint}</FieldDescription>
            <FieldError className="text-xs" errors={[errors.days]} />
          </Field>

          <Field className="gap-1" data-invalid={Boolean(errors.effectiveOn)}>
            <FieldLabel htmlFor={`${mode}-date`} className={`text-xs ${REQUIRED}`}>{config.dateLabel}</FieldLabel>
            <Input id={`${mode}-date`} type="date" {...register("effectiveOn")} aria-invalid={Boolean(errors.effectiveOn)} />
            <FieldError className="text-xs" errors={[errors.effectiveOn]} />
          </Field>

          <Field className="gap-1" data-invalid={Boolean(errors.note)}>
            <FieldLabel htmlFor={`${mode}-note`} className={`text-xs ${REQUIRED}`}>Reason</FieldLabel>
            <Textarea id={`${mode}-note`} rows={2} {...register("note")} aria-invalid={Boolean(errors.note)} />
            <FieldDescription className="text-xs">3 to 200 characters. It is kept with the entry.</FieldDescription>
            <FieldError className="text-xs" errors={[errors.note]} />
          </Field>

          {submitError && <FieldError className="text-xs" errors={[{ message: submitError }]} />}
          {!online && (
            <p role="status" className="text-sm text-muted-foreground">
              You&apos;re offline — this action requires a connection.
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={pending || !online}>{pending ? "Saving..." : config.submit}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
