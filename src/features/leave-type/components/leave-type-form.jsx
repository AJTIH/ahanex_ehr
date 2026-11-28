"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { CalendarOff } from "lucide-react";
import { leaveTypeSchema, updateLeaveTypeSchema } from "@/features/leave-type/validations/leave-type-validation";
import { GENDER_RESTRICTIONS, GENDER_RESTRICTION_LABELS } from "@/features/leave-type/constants/leave-constants";
import { YEAR_BASIS, YEAR_BASIS_CHOICES } from "@/features/leave-balance/constants/leave-balance-constants";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Checkbox } from "@/components/ui/checkbox";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { createLeaveTypeAction, updateLeaveTypeAction } from "../actions/leave-type-actions";
import { LeaveTypeInfoDialog } from "./leave-type-info-dialog";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const isOn = (value) => Boolean(Number(value));

// Each yes/no setting: the field name, its label and the line that explains it.
const FLAGS = [
  { name: "isPaid", label: "Paid", hint: "The employee is paid for the day." },
  { name: "halfDayAllowed", label: "Half day allowed", hint: "A request for half a day can be made." },
  { name: "countsForWeeklyOff", label: "Counts toward the five days of work", hint: "The day counts toward the five days of work that earn a weekly off." },
  { name: "doctorsOnly", label: "Doctors only", hint: "Only doctors can take it: a person who is not marked as a doctor on the employee record cannot apply for it." },
  { name: "exemptFromDayLimits", label: "Exempt from the day limits", hint: "Not counted and not limited by the rules on the longest stretch, the Director's days and the leave window (for example maternity)." },
  { name: "requiresDirector", label: "Always needs the Director", hint: "Every application of this type also goes to the Director, whatever its length (for example special leave)." },
];

// The three codes a leave type can show on the attendance sheet.
const SHEET_CODES = [
  { name: "attendanceCode", label: "Full day", hint: "For example CL.", placeholder: "CL" },
  { name: "halfDayCode", label: "Half day, worked the rest", hint: "For example HCL.", placeholder: "HCL" },
  { name: "halfDayNoPunchCode", label: "Half day, no punch", hint: "For example HDCL.", placeholder: "HDCL" },
];

export function LeaveTypeForm({ record, readOnly = false }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const isEdit = Boolean(record);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(isEdit ? updateLeaveTypeSchema : leaveTypeSchema),
    defaultValues: {
      code: record?.code ?? "",
      name: record?.name ?? "",
      isPaid: record ? isOn(record.is_paid) : true,
      halfDayAllowed: record ? isOn(record.half_day_allowed) : false,
      countsForWeeklyOff: record ? isOn(record.counts_for_weekly_off) : false,
      doctorsOnly: record ? isOn(record.doctors_only) : false,
      exemptFromDayLimits: record ? isOn(record.exempt_from_day_limits) : false,
      requiresDirector: record ? isOn(record.requires_director) : false,
      attendanceCode: record?.attendance_code ?? "",
      halfDayCode: record?.half_day_code ?? "",
      halfDayNoPunchCode: record?.half_day_no_punch_code ?? "",
      genderRestriction: record?.gender_restriction ?? "ANY",
      yearBasis: record?.year_basis ?? YEAR_BASIS.COMMON_DATE,
      isActive: record ? isOn(record.is_active) : true,
    },
  });

  const typedName = useWatch({ control, name: "name" });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      const common = {
        name: data.name,
        isPaid: data.isPaid,
        halfDayAllowed: data.halfDayAllowed,
        countsForWeeklyOff: data.countsForWeeklyOff,
        doctorsOnly: data.doctorsOnly,
        exemptFromDayLimits: data.exemptFromDayLimits,
        requiresDirector: data.requiresDirector,
        attendanceCode: data.attendanceCode,
        halfDayCode: data.halfDayCode,
        halfDayNoPunchCode: data.halfDayNoPunchCode,
        genderRestriction: data.genderRestriction,
        yearBasis: data.yearBasis,
      };
      try {
        if (isEdit) await unwrapAction(updateLeaveTypeAction(record.id, { ...common, isActive: data.isActive }));
        else await unwrapAction(createLeaveTypeAction({ code: data.code, ...common }));
        notifySaved({ entity: "leave type", name: data.name, isEdit });
        router.push("/settings/hrm/leave-types");
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save leave type", message);
      }
    });
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
      <SavingOverlay show={pending} />
      <Card>
        <CardHeader className="border-b">
          <div className="flex items-center gap-3">
            <Avatar className="size-12">
              <AvatarFallback className="bg-primary/10 text-primary">
                <CalendarOff className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{typedName?.trim() || (isEdit ? record.name : "New leave type")}</CardTitle>
              <CardDescription>How the leave is treated. The days each kind of employee gets are set under Entitlements.</CardDescription>
            </div>
          </div>
          <CardAction>
            <LeaveTypeInfoDialog />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <Field className="gap-1" data-invalid={Boolean(errors.code)}>
            <FieldLabel htmlFor="code" className={`text-xs ${isEdit ? "" : REQUIRED}`}>Code</FieldLabel>
            <Input id="code" {...register("code")} disabled={readOnly || isEdit} placeholder="CL" maxLength={10} className="uppercase" aria-invalid={Boolean(errors.code)} />
            <FieldDescription className="text-xs">{isEdit ? "The code cannot be changed." : "Up to 10 letters or digits. It cannot be changed later."}</FieldDescription>
            <FieldError className="text-xs" errors={[errors.code]} />
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="name" className={`text-xs ${REQUIRED}`}>Name</FieldLabel>
            <Input id="name" {...register("name")} disabled={readOnly} placeholder="Casual" aria-invalid={Boolean(errors.name)} />
            <FieldError className="text-xs" errors={[errors.name]} />
          </Field>
          <Controller
            control={control}
            name="genderRestriction"
            render={({ field }) => (
              <Field className="gap-1" data-invalid={Boolean(errors.genderRestriction)} data-disabled={readOnly}>
                <FieldLabel htmlFor="genderRestriction" className="text-xs">Who can take it</FieldLabel>
                <Select value={field.value} onValueChange={field.onChange} disabled={readOnly}>
                  <SelectTrigger id="genderRestriction" className="w-full" aria-invalid={Boolean(errors.genderRestriction)}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {GENDER_RESTRICTIONS.map((value) => (
                      <SelectItem key={value} value={value}>{GENDER_RESTRICTION_LABELS[value]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError className="text-xs" errors={[errors.genderRestriction]} />
              </Field>
            )}
          />
          <div className="hidden sm:block" aria-hidden="true" />
          {FLAGS.map(({ name, label, hint }) => (
            <Controller
              key={name}
              control={control}
              name={name}
              render={({ field }) => (
                <Field orientation="horizontal" className="items-start gap-2" data-disabled={readOnly}>
                  <Checkbox id={name} checked={field.value} onCheckedChange={(checked) => field.onChange(checked === true)} disabled={readOnly} className="mt-0.5" />
                  <div className="flex flex-col gap-0.5">
                    <FieldLabel htmlFor={name} className="text-xs font-normal">{label}</FieldLabel>
                    <FieldDescription className="text-xs">{hint}</FieldDescription>
                  </div>
                </Field>
              )}
            />
          ))}
          <FieldSet className="gap-2 sm:col-span-2" disabled={readOnly}>
            <FieldLegend variant="label" className="text-xs">Attendance sheet codes</FieldLegend>
            <FieldDescription className="text-xs">Shown on the attendance sheet for a day of this leave. Leave a box empty to show the leave type&apos;s own code.</FieldDescription>
            <div className="grid gap-x-4 gap-y-3 sm:grid-cols-3">
              {SHEET_CODES.map(({ name, label, hint, placeholder }) => (
                <Field key={name} className="gap-1" data-invalid={Boolean(errors[name])}>
                  <FieldLabel htmlFor={name} className="text-xs">{label}</FieldLabel>
                  <Input id={name} {...register(name)} disabled={readOnly} maxLength={8} placeholder={placeholder} className="uppercase" aria-invalid={Boolean(errors[name])} />
                  <FieldDescription className="text-xs">{hint}</FieldDescription>
                  <FieldError className="text-xs" errors={[errors[name]]} />
                </Field>
              ))}
            </div>
          </FieldSet>
          <Controller
            control={control}
            name="yearBasis"
            render={({ field }) => (
              <FieldSet className="gap-2 sm:col-span-2" disabled={readOnly} data-invalid={Boolean(errors.yearBasis)}>
                <FieldLegend variant="label" className="text-xs">Year basis</FieldLegend>
                <FieldDescription className="text-xs">When the unused leave of this type lapses and the next year starts fresh.</FieldDescription>
                {/* The form does not know the ledger; the service refuses the change once the type has ledger rows. */}
                <FieldDescription className="text-xs text-muted-foreground">Cannot be changed once credits are posted.</FieldDescription>
                <RadioGroup value={field.value} onValueChange={field.onChange} disabled={readOnly} aria-label="Year basis" className="gap-3">
                  {YEAR_BASIS_CHOICES.map((choice) => (
                    <Field key={choice.value} orientation="horizontal" className="items-start gap-2" data-disabled={readOnly}>
                      <RadioGroupItem id={`yearBasis-${choice.value}`} value={choice.value} className="mt-0.5" />
                      <div className="flex flex-col gap-0.5">
                        <FieldLabel htmlFor={`yearBasis-${choice.value}`} className="text-xs font-normal">{choice.label}</FieldLabel>
                        <FieldDescription className="text-xs">{choice.description}</FieldDescription>
                        <FieldDescription className="text-xs italic">{choice.example}</FieldDescription>
                      </div>
                    </Field>
                  ))}
                </RadioGroup>
                <FieldError className="text-xs" errors={[errors.yearBasis]} />
              </FieldSet>
            )}
          />
          {isEdit && (
            <Controller
              control={control}
              name="isActive"
              render={({ field }) => (
                <Field orientation="horizontal" className="self-end pb-2" data-disabled={readOnly}>
                  <Checkbox id="isActive" checked={field.value} onCheckedChange={(checked) => field.onChange(checked === true)} disabled={readOnly} />
                  <FieldLabel htmlFor="isActive" className="text-xs font-normal">Active</FieldLabel>
                </Field>
              )}
            />
          )}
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
        {!readOnly && (
          <Button type="submit" disabled={pending || !online}>
            {pending ? "Saving..." : isEdit ? "Save changes" : "Create leave type"}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
