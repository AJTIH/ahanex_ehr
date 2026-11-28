"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { CalendarDays } from "lucide-react";
import { holidaySchema, updateHolidaySchema } from "@/features/holiday/validations/holiday-validation";
import { HOLIDAY_TYPES, HOLIDAY_TYPE_LABELS, weekdayOf } from "@/features/holiday/constants/holiday-constants";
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
import { createHolidayAction, updateHolidayAction } from "../actions/holiday-actions";
import { HolidayInfoDialog } from "./holiday-info-dialog";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const isOn = (value) => Boolean(Number(value));

// defaultYear: the year chosen on the list; a new holiday starts on 1 January of it (the date is still free to change).
export function HolidayForm({ record, readOnly = false, defaultYear }) {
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
    resolver: zodResolver(isEdit ? updateHolidaySchema : holidaySchema),
    defaultValues: {
      holidayDate: record?.holiday_date ?? (defaultYear ? `${defaultYear}-01-01` : ""),
      name: record?.name ?? "",
      holidayType: record?.holiday_type ?? "FESTIVAL",
      isActive: record ? isOn(record.is_active) : true,
    },
  });

  const typedName = useWatch({ control, name: "name" });
  const typedDate = useWatch({ control, name: "holidayDate" });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      const { isActive, ...common } = data;
      try {
        if (isEdit) await unwrapAction(updateHolidayAction(record.id, { ...common, isActive }));
        else await unwrapAction(createHolidayAction(common));
        notifySaved({ entity: "holiday", name: data.name, isEdit });
        router.push(`/settings/hrm/holidays?year=${data.holidayDate.slice(0, 4)}`);
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save holiday", message);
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
                <CalendarDays className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{typedName?.trim() || (isEdit ? record.name : "New holiday")}</CardTitle>
              <CardDescription>A day the campus keeps as a holiday.</CardDescription>
            </div>
          </div>
          <CardAction>
            <HolidayInfoDialog />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <Field className="gap-1" data-invalid={Boolean(errors.holidayDate)}>
            <FieldLabel htmlFor="holidayDate" className={`text-xs ${REQUIRED}`}>Date</FieldLabel>
            <Input id="holidayDate" type="date" {...register("holidayDate")} disabled={readOnly} aria-invalid={Boolean(errors.holidayDate)} />
            <FieldDescription className="text-xs">{weekdayOf(typedDate) || "Choose the day."}</FieldDescription>
            <FieldError className="text-xs" errors={[errors.holidayDate]} />
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="name" className={`text-xs ${REQUIRED}`}>Name</FieldLabel>
            <Input id="name" {...register("name")} disabled={readOnly} maxLength={150} placeholder="Republic Day" aria-invalid={Boolean(errors.name)} />
            <FieldError className="text-xs" errors={[errors.name]} />
          </Field>
          <Controller
            control={control}
            name="holidayType"
            render={({ field }) => (
              <Field className="gap-1" data-invalid={Boolean(errors.holidayType)} data-disabled={readOnly}>
                <FieldLabel htmlFor="holidayType" className="text-xs">Type</FieldLabel>
                <Select value={field.value} onValueChange={field.onChange} disabled={readOnly}>
                  <SelectTrigger id="holidayType" className="w-full" aria-invalid={Boolean(errors.holidayType)}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {HOLIDAY_TYPES.map((value) => (
                      <SelectItem key={value} value={value}>{HOLIDAY_TYPE_LABELS[value]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError className="text-xs" errors={[errors.holidayType]} />
              </Field>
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
            {pending ? "Saving..." : isEdit ? "Save changes" : "Create holiday"}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
