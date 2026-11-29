"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch, Controller } from "react-hook-form";
import { useRouter } from "next/navigation";
import { IndianRupee } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MasterInfoDialog } from "@/components/common/master-info-dialog";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { setFeeAction } from "../actions/fee-actions";
import { FEE_TYPES, feesPath } from "../constants/fee-constants";
import { ALL, EMPTY_VALUES, feeFormResolver, toFeePayload } from "./fee-form-payload";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";

// options: { doctors: [{id, name}], categories: [{id, name}] }. today: "YYYY-MM-DD", the first date a fee can start.
// feeType: the fee chosen on the list page, if any.
export function FeeForm({ options, today, feeType = "CONSULTATION_NEW" }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm({ resolver: feeFormResolver, defaultValues: { ...EMPTY_VALUES, feeType, effectiveFrom: today } });

  const chosenType = useWatch({ control, name: "feeType" });
  const perDoctor = FEE_TYPES[chosenType]?.perDoctor ?? true;

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        await unwrapAction(setFeeAction(toFeePayload(data)));
        notifySaved({ entity: "fee", name: FEE_TYPES[data.feeType].short, isEdit: false });
        router.push(`${feesPath}?type=${data.feeType}`);
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save fee", message);
      }
    });
  }

  const choice = (name, label, items, { required = false, disabled = false, hint } = {}) => (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <Field className="gap-1" data-invalid={Boolean(errors[name])} data-disabled={disabled}>
          <FieldLabel htmlFor={name} className={`text-xs ${required ? REQUIRED : ""}`}>{label}</FieldLabel>
          <Select value={field.value} onValueChange={field.onChange} disabled={disabled}>
            <SelectTrigger id={name} className="w-full" aria-invalid={Boolean(errors[name])}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {items.map((item) => (
                <SelectItem key={item.value} value={String(item.value)}>{item.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {hint && <FieldDescription className="text-xs">{hint}</FieldDescription>}
          <FieldError className="text-xs" errors={[errors[name]]} />
        </Field>
      )}
    />
  );

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
      <SavingOverlay show={pending} />
      <Card>
        <CardHeader className="border-b">
          <div className="flex items-center gap-3">
            <Avatar className="size-12">
              <AvatarFallback className="bg-primary/10 text-primary">
                <IndianRupee className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">Set a fee</CardTitle>
              <CardDescription>{FEE_TYPES[chosenType]?.help}</CardDescription>
            </div>
          </div>
          <CardAction>
            <MasterInfoDialog
              title="Consultation fees"
              whatIsIt="The amounts charged at the front desk: the registration fee (once, for a new patient) and the consultation fee of a new or a returning patient."
              whatItsFor="Choose a doctor and a patient category to make a fee specific (for example Staff pay nothing); leave them on All for the clinic's normal fee. The most specific fee in force on the visit date is used. A fee is never edited: setting a new amount adds a row from its start date, and the old one stays as history."
              example={<pre className="font-mono text-xs leading-relaxed">{"New consultation  All doctors    All categories   300.00\nNew consultation  Dr. A. Kumar  All categories   500.00\nNew consultation  All doctors    Staff              0.00"}</pre>}
            />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          {choice("feeType", "Fee", Object.values(FEE_TYPES).map((t) => ({ value: t.value, label: t.label })), { required: true })}
          {choice("doctorId", "Doctor", [{ value: ALL, label: "All doctors" }, ...options.doctors.map((d) => ({ value: d.id, label: d.name }))], {
            disabled: !perDoctor,
            hint: perDoctor ? undefined : "The registration fee is the same for every doctor.",
          })}
          {choice("categoryId", "Patient category", [{ value: ALL, label: "All categories" }, ...options.categories.map((c) => ({ value: c.id, label: c.name }))])}
          <Field className="gap-1" data-invalid={Boolean(errors.amount)}>
            <FieldLabel htmlFor="amount" className={`text-xs ${REQUIRED}`}>Amount (₹)</FieldLabel>
            <Input id="amount" {...register("amount")} inputMode="decimal" autoComplete="off" placeholder="300" aria-invalid={Boolean(errors.amount)} />
            <FieldDescription className="text-xs">Use 0 for no fee.</FieldDescription>
            <FieldError className="text-xs" errors={[errors.amount]} />
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.effectiveFrom)}>
            <FieldLabel htmlFor="effectiveFrom" className={`text-xs ${REQUIRED}`}>Starts on</FieldLabel>
            <Input id="effectiveFrom" type="date" min={today} {...register("effectiveFrom")} aria-invalid={Boolean(errors.effectiveFrom)} />
            <FieldDescription className="text-xs">Today or a later date. The earlier fee stays until then.</FieldDescription>
            <FieldError className="text-xs" errors={[errors.effectiveFrom]} />
          </Field>
        </CardContent>
      </Card>

      {submitError && (
        <p role="alert" className="text-sm text-destructive">
          {submitError}
        </p>
      )}
      {!online && (
        <p role="status" className="text-sm text-muted-foreground">
          You&apos;re offline — this action requires a connection.
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center [&>button]:max-sm:w-full">
        <Button type="submit" disabled={pending || !online}>
          {pending ? "Saving..." : "Set fee"}
        </Button>
        <Button type="button" variant="outline" onClick={() => router.back()}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
