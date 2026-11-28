"use client";

import { useState, useTransition } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { TimerReset } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { DEFAULT_RULE_VALUES, MISSED_TREATMENT_LABEL, PENALTY_LABEL, RULES_PAGE_PATH } from "@/features/attendance/constants/attendance-rule-constants";
import { attendanceRuleSchema, updateAttendanceRuleSchema } from "@/features/attendance/validations/attendance-rule-validation";
import { createAttendanceRuleAction, updateAttendanceRuleAction } from "../actions/attendance-rule-actions";
import { AttendanceRuleInfoDialog } from "./attendance-rule-info-dialog";
import { RuleExamples } from "./rule-examples";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const ALL_ORGANIZATIONS = "all";
const NUMBER_FIELDS = Object.keys(DEFAULT_RULE_VALUES).filter((key) => typeof DEFAULT_RULE_VALUES[key] === "number");

// The organization select holds "all" for the default rule; the schema takes null. Convert before validating (the parsed result keeps null).
const resolveWithNullOrganization = (resolver) => (values, context, options) => resolver({ ...values, organizationId: values.organizationId === ALL_ORGANIZATIONS ? null : values.organizationId }, context, options);

// One whole-number field: label, what it means, the unit is in the label.
function NumberField({ name, label, help, register, errors, readOnly }) {
  return (
    <Field className="gap-1" data-invalid={Boolean(errors[name])}>
      <FieldLabel htmlFor={name} className={`text-xs ${REQUIRED}`}>{label}</FieldLabel>
      <Input id={name} inputMode="numeric" autoComplete="off" {...register(name)} disabled={readOnly} aria-invalid={Boolean(errors[name])} />
      <FieldDescription className="text-xs">{help}</FieldDescription>
      <FieldError className="text-xs" errors={[errors[name]]} />
    </Field>
  );
}

function ChoiceField({ control, name, label, help, options, errors, readOnly }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <Field className="gap-1" data-invalid={Boolean(errors[name])} data-disabled={readOnly}>
          <FieldLabel htmlFor={name} className="text-xs">{label}</FieldLabel>
          <Select value={field.value} onValueChange={field.onChange} disabled={readOnly}>
            <SelectTrigger id={name} className="w-full" aria-invalid={Boolean(errors[name])}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(options).map(([value, text]) => (
                <SelectItem key={value} value={value}>{text}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription className="text-xs">{help}</FieldDescription>
          <FieldError className="text-xs" errors={[errors[name]]} />
        </Field>
      )}
    />
  );
}

// Add / edit one rule set: the late-coming and early-going policy as numbers, with the WORKED EXAMPLES under the form recomputed live from the values
// on screen. `rule` is the saved rule (edit); `organizations` is [{ id, name }]; the default rule (no organization) cannot get an organization and
// cannot be switched off. The stale-save token of the loaded rule travels with the save.
export function AttendanceRuleForm({ rule, organizations = [], readOnly = false }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const isEdit = Boolean(rule);
  const isDefault = isEdit && rule.organizationId === null;
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm({
    resolver: resolveWithNullOrganization(zodResolver(isEdit ? updateAttendanceRuleSchema : attendanceRuleSchema)),
    defaultValues: {
      code: rule?.code ?? "",
      name: rule?.name ?? "",
      organizationId: rule ? (rule.organizationId === null ? ALL_ORGANIZATIONS : String(rule.organizationId)) : ALL_ORGANIZATIONS,
      ...Object.fromEntries(NUMBER_FIELDS.map((key) => [key, String(rule?.[key] ?? DEFAULT_RULE_VALUES[key])])),
      latePenalty: rule?.latePenalty ?? DEFAULT_RULE_VALUES.latePenalty,
      earlyPenalty: rule?.earlyPenalty ?? DEFAULT_RULE_VALUES.earlyPenalty,
      missedPunchTreatment: rule?.missedPunchTreatment ?? DEFAULT_RULE_VALUES.missedPunchTreatment,
      isActive: rule?.isActive ?? true,
      // The stale-save token is not a field on screen, but the update schema requires it: without it the form never validated and an edit could not be saved.
      expectedUpdatedAt: rule?.updatedToken ?? "",
    },
  });

  const live = useWatch({ control });
  const typedName = live.name;

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      const { code, ...rest } = data;
      try {
        if (isEdit) await unwrapAction(updateAttendanceRuleAction(rule.id, { ...rest, expectedUpdatedAt: rule.updatedToken }));
        else await unwrapAction(createAttendanceRuleAction({ code, ...rest }));
        notifySaved({ entity: "attendance rule", name: data.name, isEdit });
        router.push(RULES_PAGE_PATH);
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save the attendance rule", message);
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
                <TimerReset className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{typedName?.trim() || (isEdit ? rule.name : "New attendance rule")}</CardTitle>
              <CardDescription>The late-coming and early-going policy as numbers. Examples below show what each number does.</CardDescription>
            </div>
          </div>
          <CardAction>
            <AttendanceRuleInfoDialog />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field className="gap-1" data-invalid={Boolean(errors.code)}>
            <FieldLabel htmlFor="code" className={`text-xs ${isEdit ? "" : REQUIRED}`}>Code</FieldLabel>
            <Input id="code" {...register("code")} disabled={readOnly || isEdit} placeholder="WARD" maxLength={20} className="uppercase" aria-invalid={Boolean(errors.code)} />
            <FieldDescription className="text-xs">{isEdit ? "The code cannot be changed." : "Up to 20 letters or digits. It cannot be changed later."}</FieldDescription>
            <FieldError className="text-xs" errors={[errors.code]} />
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="name" className={`text-xs ${REQUIRED}`}>Name</FieldLabel>
            <Input id="name" {...register("name")} disabled={readOnly} placeholder="Ward staff" aria-invalid={Boolean(errors.name)} />
            <FieldError className="text-xs" errors={[errors.name]} />
          </Field>
          <Controller
            control={control}
            name="organizationId"
            render={({ field }) => (
              <Field className="gap-1" data-invalid={Boolean(errors.organizationId)} data-disabled={readOnly || isDefault}>
                <FieldLabel htmlFor="organizationId" className="text-xs">Applies to</FieldLabel>
                <Select value={field.value} onValueChange={field.onChange} disabled={readOnly || isDefault}>
                  <SelectTrigger id="organizationId" className="w-full" aria-invalid={Boolean(errors.organizationId)}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_ORGANIZATIONS}>All organizations (the default)</SelectItem>
                    {organizations.map((organization) => (
                      <SelectItem key={organization.id} value={String(organization.id)}>{organization.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription className="text-xs">{isDefault ? "The default rule applies to every organization." : "An organization's own rule wins over the default."}</FieldDescription>
                <FieldError className="text-xs" errors={[errors.organizationId]} />
              </Field>
            )}
          />
          {isEdit && (
            <Controller
              control={control}
              name="isActive"
              render={({ field }) => (
                <Field orientation="horizontal" className="self-end pb-2" data-disabled={readOnly || isDefault}>
                  <Checkbox id="isActive" checked={field.value} onCheckedChange={(checked) => field.onChange(checked === true)} disabled={readOnly || isDefault} />
                  <FieldLabel htmlFor="isActive" className="text-xs font-normal">Active{isDefault ? " (the default cannot be switched off)" : ""}</FieldLabel>
                </Field>
              )}
            />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Late coming</CardTitle>
          <CardDescription>Grace is the late minutes an employee may use without a penalty.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          <NumberField name="lateGraceDayMinutes" label="Grace per day (minutes)" help="The most grace that can be used on one day. Later than this is late without valid reason." register={register} errors={errors} readOnly={readOnly} />
          <NumberField name="lateGraceMonthMinutes" label="Grace per month (minutes)" help="The total grace in a month. Not more than this, and the daily grace cannot be higher." register={register} errors={errors} readOnly={readOnly} />
          <ChoiceField control={control} name="latePenalty" label="A late beyond the grace costs" help="Every late without valid reason." options={PENALTY_LABEL} errors={errors} readOnly={readOnly} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Early going</CardTitle>
          <CardDescription>Leaving before the end of the shift.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          <NumberField name="earlyToleranceMinutes" label="Early-going tolerance (minutes)" help="0 = any early going counts." register={register} errors={errors} readOnly={readOnly} />
          <ChoiceField control={control} name="earlyPenalty" label="An early going costs" help="Every early going." options={PENALTY_LABEL} errors={errors} readOnly={readOnly} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Punches</CardTitle>
          <CardDescription>How the punches of a day are read.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          <ChoiceField control={control} name="missedPunchTreatment" label="A missed punch is treated as" help="A day with only one punch." options={MISSED_TREATMENT_LABEL} errors={errors} readOnly={readOnly} />
          <NumberField name="regularizeWithinDays" label="Regularise within (days)" help="Shown to the employee; the request itself comes later." register={register} errors={errors} readOnly={readOnly} />
          <NumberField name="doubleTapMinutes" label="Punches closer than (minutes) count as one" help="A double tap. The earliest is the in, the latest the out." register={register} errors={errors} readOnly={readOnly} />
          <NumberField name="windowBeforeMinutes" label="Look for the in punch from (minutes before the shift)" help="Used when the shift has no punch window of its own." register={register} errors={errors} readOnly={readOnly} />
          <NumberField name="windowAfterMinutes" label="Look for the out punch until (minutes after the shift)" help="Used when the shift has no punch window of its own." register={register} errors={errors} readOnly={readOnly} />
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-4">
          <RuleExamples values={live} />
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
            {pending ? "Saving..." : isEdit ? "Save changes" : "Create rule"}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
