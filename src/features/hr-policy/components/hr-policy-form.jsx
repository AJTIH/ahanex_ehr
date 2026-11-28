"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { hrPolicySchema } from "@/features/hr-policy/validations/hr-policy-validation";
import { saveHrPolicyAction } from "../actions/hr-policy-actions";

const FIELDS = [
  { name: "reengageMaxGapDays", label: "Re-engagement gap (days)", help: "A trainee or NATS apprentice who joins as Contract within this many days of finishing keeps the same employment record; after that it is a new one." },
  { name: "probationDays", label: "Probation (days)", help: "Length of the probation a new joiner serves, counted from the joining date." },
  { name: "probationExtensionMaxDays", label: "Longest probation extension (days)", help: "How many days probation may be extended in all." },
  { name: "probationTotalMaxDays", label: "Longest total probation (days)", help: "Probation plus extension can never go beyond this." },
  { name: "renewalReviewDays", label: "Renewal review starts (days before the term ends)", help: "A term appears on the Renewals page this many days before it ends." },
];

const AUTO_SWITCHES = [
  { name: "autoRenewEnabled", label: "Renew contracts automatically", help: "When on, a renewal that a person has approved ahead of time is carried out automatically on its start date. A contract nobody approved is never renewed or closed by the system." },
  { name: "probationAutoConfirmEnabled", label: "Confirm probation automatically", help: "A probation is confirmed automatically the number of days below after its end date, when no final review was recorded." },
  { name: "autoCloseTraineeEnabled", label: "Close trainee and apprentice terms automatically", help: "Trainee and NATS terms are closed automatically at their end date." },
];

const ATTENDANCE_FIELDS = [
  { name: "oneHourPerMonth", label: "One-hour permissions per month", help: "How many one-hour permissions a person may take in a month; not more than the yearly limit." },
  { name: "oneHourPerYear", label: "One-hour permissions per year", help: "How many one-hour permissions a person may take in a year (0 to 60)." },
  { name: "regularizeLevel1Max", label: "Regularization: first level maximum", help: "Missed-punch regularizations a person may make in an employee year with the approval of the head of department and HR; more need the next level (1 to 60)." },
  { name: "regularizeLevel2Max", label: "Regularization: second level maximum", help: "Regularizations in an employee year allowed with the next level (HOD, HR, IT and SMO); more than this also need management. Must be more than the first level (1 to 60)." },
  { name: "regularizeMonthMax", label: "Regularization: free requests a month", help: "How many regularizations a person may make in a calendar month without management's approval; one more in the month needs management (1 to 31)." },
  { name: "attendanceLockDay", label: "Attendance lock day", help: "Day of the next month on which the previous month's attendance is locked (1 to 28)." },
  { name: "attendanceLockTime", label: "Attendance lock time", help: "Time of day, in 24-hour HH:MM, at which the attendance is locked on that day.", type: "time" },
  { name: "compOffWithinDays", label: "Compensatory off within (days)", help: "A compensatory off must be taken within this many days of the extra work (1 to 365)." },
  { name: "hodApprovalDays", label: "Head of department must act within (days)", help: "Days the head of department has to approve or reject a request (1 to 30)." },
];

// The three leave day-limit rules: each has an ON/OFF switch next to its number(s); while a switch is off its numbers are kept but not used.
const LEAVE_RULES = [
  {
    switchName: "leaveMaxConsecutiveRuleEnabled",
    label: "Limit the days of leave in one stretch",
    help: "When on, a leave longer than the number below (counted across holidays and weekly offs) is refused. Leave types marked as exempt are not counted.",
    fields: [{ name: "leaveMaxConsecutiveDays", label: "Longest leave in one stretch (days)", help: "The most days of leave that can be taken in a row (1 to 60)." }],
  },
  {
    switchName: "leaveDirectorRuleEnabled",
    label: "Ask the Director for a long leave",
    help: "When on, a leave longer than the number below also needs the Director's approval. A leave type marked as needing the Director always does.",
    fields: [{ name: "leaveDirectorAboveDays", label: "Director approval above (days)", help: "Fewer than the longest stretch when both rules are on (1 to 60)." }],
  },
  {
    switchName: "leaveWindowRuleEnabled",
    label: "Watch the leave taken within a window",
    help: "When on, leave beyond the number below within the window is flagged for HR's decision. Leave types marked as exempt are not counted.",
    fields: [
      { name: "leaveWindowDays", label: "Leave window (days)", help: "The number of days over which leave taken is counted (1 to 60)." },
      { name: "leaveWindowMaxDays", label: "Most leave within the window (days)", help: "The most leave allowed within the window; not more than the window itself." },
    ],
  },
];

const JOINING_FIELDS = [
  { name: "joiningBackdateMaxDays", label: "Joining date: furthest back (days)", help: "A new employee's joining date may be back-dated by at most this many days (0 to 183 — never more than 6 months)." },
  { name: "joiningFutureMaxDays", label: "Joining date: furthest ahead (days)", help: "A new employee's joining date may be at most this many days in the future (0 to 365)." },
];

const toNumber = (value) => (value === "" || value === undefined ? undefined : Number(value));

export function HrPolicyForm({ policy, readOnly = false }) {
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm({ resolver: zodResolver(hrPolicySchema), defaultValues: policy });

  const leaveSwitches = useWatch({ control, name: LEAVE_RULES.map((rule) => rule.switchName) });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        await unwrapAction(saveHrPolicyAction(data));
        notifySaved({ entity: "HR policy settings", isEdit: true });
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save the HR policy settings", message);
      }
    });
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
      <SavingOverlay show={pending} />
      <Card>
        <CardHeader>
          <CardTitle>HR policy numbers</CardTitle>
          <CardDescription>The values behind HR Policy - TMC. A change applies to the next term or probation action.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          {FIELDS.map(({ name, label, help }) => (
            <Field key={name} className="gap-1" data-invalid={Boolean(errors[name])}>
              <FieldLabel htmlFor={name} className="text-xs">{label}</FieldLabel>
              <Input id={name} type="number" inputMode="numeric" {...register(name, { setValueAs: toNumber })} disabled={readOnly} aria-invalid={Boolean(errors[name])} />
              <FieldDescription className="text-xs">{help}</FieldDescription>
              <FieldError className="text-xs" errors={[errors[name]]} />
            </Field>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Automatic actions</CardTitle>
          <CardDescription>What the system does by itself each day. Every switch starts off; nothing happens until it is turned on.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {AUTO_SWITCHES.map(({ name, label, help }) => (
            <Controller
              key={name}
              name={name}
              control={control}
              render={({ field }) => (
                <Field orientation="horizontal" className="items-start gap-3">
                  <Switch id={name} checked={Boolean(field.value)} onCheckedChange={field.onChange} disabled={readOnly} />
                  <div className="flex flex-col gap-0.5">
                    <FieldLabel htmlFor={name}>{label}</FieldLabel>
                    <FieldDescription className="text-xs">{help}</FieldDescription>
                  </div>
                </Field>
              )}
            />
          ))}
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
            <Field className="gap-1" data-invalid={Boolean(errors.probationAutoConfirmDays)}>
              <FieldLabel htmlFor="probationAutoConfirmDays" className="text-xs">Wait before confirming probation (days)</FieldLabel>
              <Input id="probationAutoConfirmDays" type="number" inputMode="numeric" {...register("probationAutoConfirmDays", { setValueAs: toNumber })} disabled={readOnly} aria-invalid={Boolean(errors.probationAutoConfirmDays)} />
              <FieldDescription className="text-xs">Days after the probation ends before it is confirmed automatically (0 to 60).</FieldDescription>
              <FieldError className="text-xs" errors={[errors.probationAutoConfirmDays]} />
            </Field>
            <Field className="gap-1" data-invalid={Boolean(errors.workerTime)}>
              <FieldLabel htmlFor="workerTime" className="text-xs">Daily run time</FieldLabel>
              <Input id="workerTime" type="time" {...register("workerTime")} disabled={readOnly} aria-invalid={Boolean(errors.workerTime)} />
              <FieldDescription className="text-xs">The time of day, in 24-hour HH:MM, when the automatic actions run.</FieldDescription>
              <FieldError className="text-xs" errors={[errors.workerTime]} />
            </Field>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Attendance and leave</CardTitle>
          <CardDescription>The limits behind permissions, regularization, attendance lock and leave. Values come from the draft HR policy; a change applies to new requests.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <p className="text-sm text-muted-foreground sm:col-span-2">
            Late-coming grace (per day and per month) is now set in{" "}
            <Link href="/settings/hrm/attendance-rules" className="font-medium text-primary underline-offset-4 hover:underline">
              Attendance rules
            </Link>
            , together with early going, missed punches and worked examples.
          </p>
          {ATTENDANCE_FIELDS.map(({ name, label, help, type }) => (
            <Field key={name} className="gap-1" data-invalid={Boolean(errors[name])}>
              <FieldLabel htmlFor={name} className="text-xs">{label}</FieldLabel>
              <Input id={name} type={type ?? "number"} inputMode={type ? undefined : "numeric"} {...register(name, type ? undefined : { setValueAs: toNumber })} disabled={readOnly} aria-invalid={Boolean(errors[name])} />
              <FieldDescription className="text-xs">{help}</FieldDescription>
              <FieldError className="text-xs" errors={[errors[name]]} />
            </Field>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Leave day limits</CardTitle>
          <CardDescription>The policy&apos;s limits on how much leave can be taken. Turn a rule off to stop it being applied; its number is kept for when it is turned on again.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          {LEAVE_RULES.map(({ switchName, label, help, fields }, index) => {
            const on = leaveSwitches?.[index] !== false;
            return (
              <div key={switchName} className="flex flex-col gap-3">
                <Controller
                  name={switchName}
                  control={control}
                  render={({ field }) => (
                    <Field orientation="horizontal" className="items-start gap-3">
                      <Switch id={switchName} checked={field.value !== false} onCheckedChange={field.onChange} disabled={readOnly} />
                      <div className="flex flex-col gap-0.5">
                        <FieldLabel htmlFor={switchName}>{label}</FieldLabel>
                        <FieldDescription className="text-xs">{help}</FieldDescription>
                      </div>
                    </Field>
                  )}
                />
                <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
                  {fields.map(({ name, label: numberLabel, help: numberHelp }) => (
                    <Field key={name} className="gap-1" data-invalid={Boolean(errors[name])}>
                      <FieldLabel htmlFor={name} className="text-xs">{numberLabel}</FieldLabel>
                      <Input id={name} type="number" inputMode="numeric" {...register(name, { setValueAs: toNumber })} disabled={readOnly || !on} aria-invalid={Boolean(errors[name])} />
                      <FieldDescription className="text-xs">{numberHelp}</FieldDescription>
                      <FieldError className="text-xs" errors={[errors[name]]} />
                    </Field>
                  ))}
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Joining date</CardTitle>
          <CardDescription>How far from today the joining date of a new employee may be. Back-dating can never go beyond 6 months.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          {JOINING_FIELDS.map(({ name, label, help }) => (
            <Field key={name} className="gap-1" data-invalid={Boolean(errors[name])}>
              <FieldLabel htmlFor={name} className="text-xs">{label}</FieldLabel>
              <Input id={name} type="number" inputMode="numeric" {...register(name, { setValueAs: toNumber })} disabled={readOnly} aria-invalid={Boolean(errors[name])} />
              <FieldDescription className="text-xs">{help}</FieldDescription>
              <FieldError className="text-xs" errors={[errors[name]]} />
            </Field>
          ))}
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
