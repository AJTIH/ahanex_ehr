"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { AlarmClock } from "lucide-react";
import { shiftSchema, updateShiftSchema } from "@/features/shift/validations/shift-validation";
import { SHIFT_KINDS, SHIFT_KIND_LABELS } from "@/features/shift/constants/shift-constants";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Checkbox } from "@/components/ui/checkbox";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { createShiftAction, updateShiftAction } from "../actions/shift-actions";
import { ShiftInfoDialog } from "./shift-info-dialog";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const isOn = (value) => Boolean(Number(value));

// The time boxes of a work shift: field name, label, whether it is required.
const TIMES = [
  { name: "startTime", label: "Start time", required: true },
  { name: "endTime", label: "End time", required: true },
  { name: "breakStart", label: "Break start" },
  { name: "breakEnd", label: "Break end" },
  { name: "inWindowStart", label: "Punch-in window from" },
  { name: "inWindowEnd", label: "Punch-in window until" },
  { name: "outWindowStart", label: "Punch-out window from" },
  { name: "outWindowEnd", label: "Punch-out window until" },
];

export function ShiftForm({ record, readOnly = false }) {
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
    resolver: zodResolver(isEdit ? updateShiftSchema : shiftSchema),
    defaultValues: {
      code: record?.code ?? "",
      name: record?.name ?? "",
      kind: record?.kind ?? "WORK",
      startTime: record?.start_time ?? "",
      endTime: record?.end_time ?? "",
      crossesMidnight: record ? isOn(record.crosses_midnight) : false,
      breakStart: record?.break_start ?? "",
      breakEnd: record?.break_end ?? "",
      inWindowStart: record?.in_window_start ?? "",
      inWindowEnd: record?.in_window_end ?? "",
      outWindowStart: record?.out_window_start ?? "",
      outWindowEnd: record?.out_window_end ?? "",
      isNightShift: record ? isOn(record.is_night_shift) : false,
      isActive: record ? isOn(record.is_active) : true,
    },
  });

  const typedName = useWatch({ control, name: "name" });
  const kind = useWatch({ control, name: "kind" });
  const isWork = kind === "WORK";

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      // The schema has already cleared the times and flags of an off kind.
      const { code, isActive, ...common } = data;
      try {
        if (isEdit) await unwrapAction(updateShiftAction(record.id, { ...common, isActive }));
        else await unwrapAction(createShiftAction({ code, ...common }));
        notifySaved({ entity: "shift", name: data.name, isEdit });
        router.push("/settings/hrm/shifts");
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save shift", message);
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
                <AlarmClock className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{typedName?.trim() || (isEdit ? record.name : "New shift")}</CardTitle>
              <CardDescription>A duty pattern. The departments that may use it are set with the Departments button on the list.</CardDescription>
            </div>
          </div>
          <CardAction>
            <ShiftInfoDialog />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <Field className="gap-1" data-invalid={Boolean(errors.code)}>
            <FieldLabel htmlFor="code" className={`text-xs ${isEdit ? "" : REQUIRED}`}>Code</FieldLabel>
            <Input id="code" {...register("code")} disabled={readOnly || isEdit} placeholder="M" maxLength={20} className="uppercase" aria-invalid={Boolean(errors.code)} />
            <FieldDescription className="text-xs">{isEdit ? "The code cannot be changed." : "Up to 20 letters or digits. It cannot be changed later."}</FieldDescription>
            <FieldError className="text-xs" errors={[errors.code]} />
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="name" className={`text-xs ${REQUIRED}`}>Name</FieldLabel>
            <Input id="name" {...register("name")} disabled={readOnly} placeholder="Morning" aria-invalid={Boolean(errors.name)} />
            <FieldError className="text-xs" errors={[errors.name]} />
          </Field>
          <Controller
            control={control}
            name="kind"
            render={({ field }) => (
              <Field className="gap-1" data-invalid={Boolean(errors.kind)} data-disabled={readOnly}>
                <FieldLabel htmlFor="kind" className="text-xs">Kind</FieldLabel>
                <Select value={field.value} onValueChange={field.onChange} disabled={readOnly}>
                  <SelectTrigger id="kind" className="w-full" aria-invalid={Boolean(errors.kind)}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SHIFT_KINDS.map((value) => (
                      <SelectItem key={value} value={value}>{SHIFT_KIND_LABELS[value]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError className="text-xs" errors={[errors.kind]} />
              </Field>
            )}
          />
          <div className="hidden sm:block" aria-hidden="true" />

          {isWork && (
            <>
              {TIMES.map(({ name, label, required }) => (
                <Field key={name} className="gap-1" data-invalid={Boolean(errors[name])}>
                  <FieldLabel htmlFor={name} className={`text-xs ${required ? REQUIRED : ""}`}>{label}</FieldLabel>
                  <Input id={name} type="time" step="60" {...register(name)} disabled={readOnly} aria-invalid={Boolean(errors[name])} />
                  <FieldError className="text-xs" errors={[errors[name]]} />
                </Field>
              ))}
              <Controller
                control={control}
                name="crossesMidnight"
                render={({ field }) => (
                  <Field orientation="horizontal" className="items-start gap-2" data-disabled={readOnly}>
                    <Checkbox id="crossesMidnight" checked={field.value} onCheckedChange={(checked) => field.onChange(checked === true)} disabled={readOnly} className="mt-0.5" />
                    <div className="flex flex-col gap-0.5">
                      <FieldLabel htmlFor="crossesMidnight" className="text-xs font-normal">Ends after midnight</FieldLabel>
                      <FieldDescription className="text-xs">The end time is on the next day, like 19:00 to 07:00.</FieldDescription>
                    </div>
                  </Field>
                )}
              />
              <Controller
                control={control}
                name="isNightShift"
                render={({ field }) => (
                  <Field orientation="horizontal" className="items-start gap-2" data-disabled={readOnly}>
                    <Checkbox id="isNightShift" checked={field.value} onCheckedChange={(checked) => field.onChange(checked === true)} disabled={readOnly} className="mt-0.5" />
                    <div className="flex flex-col gap-0.5">
                      <FieldLabel htmlFor="isNightShift" className="text-xs font-normal">Night shift</FieldLabel>
                      <FieldDescription className="text-xs">Counted as a night shift (for example for night allowance).</FieldDescription>
                    </div>
                  </Field>
                )}
              />
            </>
          )}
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
            {pending ? "Saving..." : isEdit ? "Save changes" : "Create shift"}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
