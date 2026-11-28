"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { leaveCreditPolicySchema } from "@/features/leave-balance/validations/leave-credit-policy-validation";
import {
  ACCRUAL_START_SETTING,
  CATEGORY_CHANGE_BALANCE_SETTING,
  CATEGORY_CHANGE_YEAR_SETTING,
  COMMON_DATE_SETTING,
  FIRST_CREDIT_SETTING,
  YEAR_BASIS_NOTE,
} from "@/features/leave-balance/constants/policy-choices";
import { saveLeaveCreditPolicyAction } from "../actions/leave-credit-policy-actions";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"].map(
  (label, index) => ({ value: String(index + 1).padStart(2, "0"), label }),
);

// "MM-DD" is read in a common (non-leap) year, as the schema does: February has 28 days, so "28 February" means its last day.
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const daysIn = (month) => DAYS_IN_MONTH[Number(month) - 1] ?? 31;
const pad = (number) => String(number).padStart(2, "0");

// One setting whose answer is one of a few choices: each choice shows what it means and an example under it.
function ChoiceCard({ control, name, setting, readOnly, errors }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{setting.heading}</CardTitle>
        <CardDescription>{setting.intro}</CardDescription>
      </CardHeader>
      <CardContent>
        <Controller
          control={control}
          name={name}
          render={({ field }) => (
            <RadioGroup value={field.value} onValueChange={field.onChange} disabled={readOnly} aria-label={setting.heading} className="gap-4">
              {setting.choices.map((choice) => (
                <Field key={choice.value} orientation="horizontal" className="items-start gap-2" data-disabled={readOnly}>
                  <RadioGroupItem id={`${name}-${choice.value}`} value={choice.value} className="mt-0.5" />
                  <div className="flex flex-col gap-1">
                    <FieldLabel htmlFor={`${name}-${choice.value}`}>{choice.label}</FieldLabel>
                    <FieldDescription className="text-xs">{choice.description}</FieldDescription>
                    <FieldDescription className="border-l-2 border-border pl-2 text-xs italic">{choice.example}</FieldDescription>
                  </div>
                </Field>
              ))}
            </RadioGroup>
          )}
        />
        <FieldError className="mt-2 text-xs" errors={[errors[name]]} />
      </CardContent>
    </Card>
  );
}

// The notice shown when the settings the credit keys depend on are locked (credits have been posted).
export const POLICY_LOCKED_NOTICE =
  "Locked: leave credits have already been posted, so these settings (the common year end, what happens at a category change, and when the first credit lands) can no longer be changed.";

// `locked`: the common year end (S1a), the category-change year (S2) and the first credit (S4) are disabled. Their controls are
// disabled in the UI only (Controller keeps their values in the form state), so a save still submits the unchanged values and the
// schema passes; the service refuses any change of them on its own.
export function LeaveCreditPolicyForm({ policy, readOnly = false, locked = false }) {
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm({ resolver: zodResolver(leaveCreditPolicySchema), defaultValues: policy });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        await unwrapAction(saveLeaveCreditPolicyAction(data));
        notifySaved({ entity: "Leave credit policy", isEdit: true });
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save the leave credit policy", message);
      }
    });
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
      <SavingOverlay show={pending} />
      {locked && <p className="text-sm text-muted-foreground">{POLICY_LOCKED_NOTICE}</p>}

      <Card>
        <CardHeader>
          <CardTitle>{COMMON_DATE_SETTING.heading}</CardTitle>
          <CardDescription>{COMMON_DATE_SETTING.intro}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Controller
            control={control}
            name="commonYearEnd"
            render={({ field }) => {
              const [month = "12", day = "31"] = String(field.value ?? "").split("-");
              const chooseMonth = (nextMonth) => field.onChange(`${nextMonth}-${pad(Math.min(Number(day) || 1, daysIn(nextMonth)))}`);
              const chooseDay = (nextDay) => field.onChange(`${month}-${nextDay}`);
              return (
                <div className="flex flex-col gap-2" data-invalid={Boolean(errors.commonYearEnd)}>
                  <div className="grid grid-cols-2 gap-3 sm:max-w-md">
                    <Field className="gap-1">
                      <FieldLabel htmlFor="commonYearEndMonth" className="text-xs">Month</FieldLabel>
                      <Select value={month} onValueChange={chooseMonth} disabled={readOnly || locked}>
                        <SelectTrigger id="commonYearEndMonth" className="w-full" aria-invalid={Boolean(errors.commonYearEnd)}>
                          <SelectValue placeholder="Month" />
                        </SelectTrigger>
                        <SelectContent>
                          {MONTHS.map((item) => (
                            <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field className="gap-1">
                      <FieldLabel htmlFor="commonYearEndDay" className="text-xs">Day of month</FieldLabel>
                      <Select value={day} onValueChange={chooseDay} disabled={readOnly || locked}>
                        <SelectTrigger id="commonYearEndDay" className="w-full" aria-invalid={Boolean(errors.commonYearEnd)}>
                          <SelectValue placeholder="Day" />
                        </SelectTrigger>
                        <SelectContent>
                          {Array.from({ length: daysIn(month) }, (_, index) => pad(index + 1)).map((value) => (
                            <SelectItem key={value} value={value}>{String(Number(value))}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                  </div>
                  <FieldDescription className="text-xs">{COMMON_DATE_SETTING.description}</FieldDescription>
                  <FieldDescription className="border-l-2 border-border pl-2 text-xs italic">{COMMON_DATE_SETTING.example}</FieldDescription>
                  <FieldDescription className="text-xs">{COMMON_DATE_SETTING.monthHint}</FieldDescription>
                </div>
              );
            }}
          />
          <FieldError className="text-xs" errors={[errors.commonYearEnd]} />
          <p className="text-xs text-muted-foreground">
            {YEAR_BASIS_NOTE.text}{" "}
            <Link href={YEAR_BASIS_NOTE.linkUrl} className="font-medium text-primary underline underline-offset-2">{YEAR_BASIS_NOTE.linkLabel}</Link>
          </p>
        </CardContent>
      </Card>

      <ChoiceCard control={control} name="categoryChangeYear" setting={CATEGORY_CHANGE_YEAR_SETTING} readOnly={readOnly || locked} errors={errors} />
      <ChoiceCard control={control} name="categoryChangeBalance" setting={CATEGORY_CHANGE_BALANCE_SETTING} readOnly={readOnly} errors={errors} />
      <ChoiceCard control={control} name="firstCredit" setting={FIRST_CREDIT_SETTING} readOnly={readOnly || locked} errors={errors} />

      <Card>
        <CardHeader>
          <CardTitle>{ACCRUAL_START_SETTING.heading}</CardTitle>
          <CardDescription>{ACCRUAL_START_SETTING.intro}</CardDescription>
        </CardHeader>
        <CardContent>
          <Field className="gap-1 sm:max-w-xs" data-invalid={Boolean(errors.accrualStartDate)}>
            <FieldLabel htmlFor="accrualStartDate" className="text-xs">{ACCRUAL_START_SETTING.label}</FieldLabel>
            <Input id="accrualStartDate" type="date" {...register("accrualStartDate")} disabled={readOnly} aria-invalid={Boolean(errors.accrualStartDate)} />
            <FieldDescription className="text-xs">{ACCRUAL_START_SETTING.description}</FieldDescription>
            <FieldDescription className="border-l-2 border-border pl-2 text-xs italic">{ACCRUAL_START_SETTING.example}</FieldDescription>
            <FieldError className="text-xs" errors={[errors.accrualStartDate]} />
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
      {!readOnly && (
        <div>
          <Button type="submit" disabled={pending || !online}>
            {pending ? "Saving..." : "Save settings"}
          </Button>
        </div>
      )}
    </form>
  );
}
