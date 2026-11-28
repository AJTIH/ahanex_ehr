"use client";

import { useMemo, useState, useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { carryForwardSchema, lapseAwaitingSchema, daysToTenths } from "@/features/leave-balance/validations/leave-ledger-validation";
import { carryForwardAction, lapseAwaitingAction } from "@/features/leave-balance/actions/leave-ledger-actions";
import { tenthsText } from "@/features/leave-balance/constants/ledger-text";
import { shortDate } from "@/features/employee/components/employment-indicators";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const DAYS_TEXT = /^-?\d{1,3}(\.\d)?$/;

// "CL, 1 Jan 2026 – 31 Dec 2026, 3.0 days waiting" for the dialog's description.
const describeRow = (row) => `Emp No ${row.empNo} (${row.fullName}). ${row.code ?? "Leave"} of ${shortDate(row.cycleStart)} – ${shortDate(row.cycleEnd)}: ${row.remaining} days waiting.`;

// Days typed -> integer tenths, or null when it is not a valid, positive days value. Exact: daysToTenths reads the digits, never a float.
function typedTenths(text) {
  const value = String(text ?? "").trim();
  if (!DAYS_TEXT.test(value)) return null;
  const tenths = daysToTenths(value);
  return tenths > 0 ? tenths : null;
}

// Awaiting HR: carry some or all of an old balance into the new leave year; whatever is not carried lapses. The days default to
// everything that is waiting and cannot exceed it; the sentence under the box says live how many are carried and how many lapse
// (integer tenths, so no rounding). A reason is required (3 to 200 characters). The server decides again, and may carry less when the new
// category has a maximum balance. `row` is an item of leaveLedgerService.listAwaiting().
export function CarryForwardDialog({ row, disabled = false }) {
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const remainingTenths = daysToTenths(row.remaining);

  const schema = useMemo(
    () =>
      carryForwardSchema.pick({ days: true, note: true }).superRefine((value, ctx) => {
        const tenths = typedTenths(value.days);
        if (tenths !== null && tenths > remainingTenths) {
          ctx.addIssue({ code: "custom", path: ["days"], message: `At most ${row.remaining} days are waiting; enter that or less.` });
        }
      }),
    [remainingTenths, row.remaining],
  );

  const {
    register,
    handleSubmit,
    control,
    reset,
    formState: { errors },
  } = useForm({ resolver: zodResolver(schema), defaultValues: { days: row.remaining, note: "" } });

  const typed = useWatch({ control, name: "days" });
  const tenths = typedTenths(typed);
  const preview = tenths !== null && tenths <= remainingTenths ? `${tenthsText(tenths)} days carried forward, ${tenthsText(remainingTenths - tenths)} lapse` : null;

  function onOpenChange(next) {
    setOpen(next);
    if (!next) {
      reset({ days: row.remaining, note: "" });
      setSubmitError(null);
    }
  }

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        const result = await unwrapAction(carryForwardAction(row.employmentId, { leaveTypeId: row.leaveTypeId, cycleStart: row.cycleStart, days: data.days, note: data.note }));
        toast.success(`${result.carried} days carried forward, ${result.lapsed} lapsed`, {
          description: result.capped ? "The new leave year's maximum balance cut the amount carried." : undefined,
        });
        onOpenChange(false);
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't carry the balance forward", message);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" disabled={disabled || row.creditsPending}>Carry forward</Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>Carry forward</DialogTitle>
            <DialogDescription>{describeRow(row)}</DialogDescription>
          </DialogHeader>

          <Field className="gap-1" data-invalid={Boolean(errors.days)}>
            <FieldLabel htmlFor={`carry-days-${row.employmentId}-${row.leaveTypeId}`} className={`text-xs ${REQUIRED}`}>Days to carry forward</FieldLabel>
            <Input
              id={`carry-days-${row.employmentId}-${row.leaveTypeId}`}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              {...register("days")}
              aria-invalid={Boolean(errors.days)}
            />
            <FieldDescription className="text-xs" aria-live="polite">
              {preview ?? `Up to ${row.remaining} days. The rest of the old balance lapses.`}
            </FieldDescription>
            <FieldError className="text-xs" errors={[errors.days]} />
          </Field>

          <Field className="gap-1" data-invalid={Boolean(errors.note)}>
            <FieldLabel htmlFor={`carry-note-${row.employmentId}-${row.leaveTypeId}`} className={`text-xs ${REQUIRED}`}>Reason</FieldLabel>
            <Textarea id={`carry-note-${row.employmentId}-${row.leaveTypeId}`} rows={2} {...register("note")} aria-invalid={Boolean(errors.note)} />
            <FieldDescription className="text-xs">3 to 200 characters. It is kept with the entries.</FieldDescription>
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
            <Button type="submit" disabled={pending || !online}>{pending ? "Saving..." : "Carry forward"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Awaiting HR: let the whole old balance of one leave year lapse. A confirmation with a required reason.
export function LapseDialog({ row, disabled = false }) {
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm({ resolver: zodResolver(lapseAwaitingSchema.pick({ note: true })), defaultValues: { note: "" } });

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
        const result = await unwrapAction(lapseAwaitingAction(row.employmentId, { leaveTypeId: row.leaveTypeId, cycleStart: row.cycleStart, note: data.note }));
        toast.success(`${result.lapsed} days lapsed`);
        onOpenChange(false);
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't lapse the balance", message);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" disabled={disabled || row.creditsPending}>Lapse</Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>Lapse the old balance</DialogTitle>
            <DialogDescription>{describeRow(row)} All of it will lapse and none is carried forward. This is kept in the ledger and cannot be undone here.</DialogDescription>
          </DialogHeader>

          <Field className="gap-1" data-invalid={Boolean(errors.note)}>
            <FieldLabel htmlFor={`lapse-note-${row.employmentId}-${row.leaveTypeId}`} className={`text-xs ${REQUIRED}`}>Reason</FieldLabel>
            <Textarea id={`lapse-note-${row.employmentId}-${row.leaveTypeId}`} rows={2} {...register("note")} aria-invalid={Boolean(errors.note)} />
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
            <Button type="submit" variant="destructive" disabled={pending || !online}>{pending ? "Saving..." : "Lapse the balance"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
