"use client";

import { useState, useTransition } from "react";
import { Controller, useFieldArray, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { createRoomTypeSchema, updateRoomTypeSchema } from "../validations/ip-room-type-validation";
import { createRoomTypeAction, updateRoomTypeAction } from "../actions/ip-room-type-actions";
import { RateGrid } from "./rate-grid";
import { RoomTypeInfoDialog } from "./room-type-info-dialog";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const LIST = "/settings/ip/room-types";

// roomType: the existing room type (with `rates` in force today, `upcoming` and `history`) when editing. categories: the procedure categories for the grid.
export function RoomTypeForm({ roomType, categories, roomRentCategoryId, today, readOnly = false }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const isEdit = Boolean(roomType);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const startRates = roomType?.rates?.length
    ? roomType.rates.map((r) => ({ categoryId: String(r.categoryId), dayRate: r.dayRate, hourlyRate: r.hourlyRate }))
    : [{ categoryId: roomRentCategoryId ? String(roomRentCategoryId) : "", dayRate: "0.00", hourlyRate: "0.00" }];

  const { register, handleSubmit, control, formState: { errors } } = useForm({
    resolver: zodResolver(isEdit ? updateRoomTypeSchema : createRoomTypeSchema),
    defaultValues: {
      code: roomType?.code ?? "",
      name: roomType?.name ?? "",
      shortName: roomType?.shortName ?? "",
      isIcu: roomType?.isIcu ?? false,
      isActive: roomType?.isActive ?? true,
      effectiveFrom: today,
      rates: startRates,
    },
  });
  const { fields, append, remove } = useFieldArray({ control, name: "rates" });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        const payload = { name: data.name, shortName: data.shortName, isIcu: data.isIcu, effectiveFrom: data.effectiveFrom, rates: data.rates };
        if (isEdit) await unwrapAction(updateRoomTypeAction(roomType.id, { ...payload, isActive: data.isActive }));
        else await unwrapAction(createRoomTypeAction({ ...payload, code: data.code }));
        notifySaved({ entity: "room type", name: data.name, isEdit });
        router.push(LIST);
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save room type", message);
      }
    });
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
      <SavingOverlay show={pending} />
      <Card>
        <CardHeader>
          <CardTitle>Basic information</CardTitle>
          <CardDescription>{isEdit ? `Room type code ${roomType.code}` : "Name the room type."}</CardDescription>
          <CardAction>
            <RoomTypeInfoDialog />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field className="gap-1" data-invalid={Boolean(errors.code)}>
            <FieldLabel htmlFor="code" className={`text-xs ${isEdit ? "" : REQUIRED}`}>Code</FieldLabel>
            <Input id="code" {...register("code")} disabled={isEdit || readOnly} maxLength={20} placeholder="ACDLX" aria-invalid={Boolean(errors.code)} />
            <FieldError className="text-xs" errors={[errors.code]} />
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="name" className={`text-xs ${REQUIRED}`}>Description</FieldLabel>
            <Input id="name" {...register("name")} disabled={readOnly} maxLength={100} placeholder="A/C Deluxe" aria-invalid={Boolean(errors.name)} />
            <FieldError className="text-xs" errors={[errors.name]} />
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.shortName)}>
            <FieldLabel htmlFor="shortName" className={`text-xs ${REQUIRED}`}>Short name</FieldLabel>
            <Input id="shortName" {...register("shortName")} disabled={readOnly} maxLength={20} placeholder="ACDLX" aria-invalid={Boolean(errors.shortName)} />
            <FieldError className="text-xs" errors={[errors.shortName]} />
          </Field>
          <Controller
            control={control}
            name="isIcu"
            render={({ field }) => (
              <Field orientation="horizontal" className="self-end pb-2">
                <Checkbox id="isIcu" checked={field.value} disabled={readOnly} onCheckedChange={(c) => field.onChange(c === true)} />
                <FieldLabel htmlFor="isIcu" className="text-xs font-normal">ICU</FieldLabel>
              </Field>
            )}
          />
          {isEdit && (
            <Controller
              control={control}
              name="isActive"
              render={({ field }) => (
                <Field orientation="horizontal" className="self-end pb-2">
                  <Checkbox id="isActive" checked={field.value} disabled={readOnly} onCheckedChange={(c) => field.onChange(c === true)} />
                  <FieldLabel htmlFor="isActive" className="text-xs font-normal">Active</FieldLabel>
                </Field>
              )}
            />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Room amount entry</CardTitle>
          <CardDescription>One row for each charge head. Day rate is charged for a full day; the hourly rate is used for part of a day when the billing policy is Partial day (0 = pro-rata of the day rate). Taking a head off the list sets its rate to 0.00 from the date below.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Field className="max-w-60 gap-1" data-invalid={Boolean(errors.effectiveFrom)}>
            <FieldLabel htmlFor="effectiveFrom" className={`text-xs ${REQUIRED}`}>Rates apply from</FieldLabel>
            <Input id="effectiveFrom" type="date" {...register("effectiveFrom")} disabled={readOnly} min={isEdit ? today : undefined} aria-invalid={Boolean(errors.effectiveFrom)} />
            <FieldDescription className="text-xs">A changed rate applies from this date. Charges already made are not changed.</FieldDescription>
            <FieldError className="text-xs" errors={[errors.effectiveFrom]} />
          </Field>
          <RateGrid control={control} register={register} errors={errors} fields={fields} append={append} remove={remove} categories={categories} roomRentCategoryId={roomRentCategoryId} readOnly={readOnly} />
          {isEdit && roomType.upcoming?.length > 0 && (
            <div className="rounded-md bg-muted/50 p-3 text-xs text-muted-foreground">
              <p className="font-medium text-foreground">Rates still to start</p>
              <ul className="mt-1 flex flex-col gap-0.5">
                {roomType.upcoming.map((r) => (
                  <li key={r.id}>{r.effectiveFrom}: {r.categoryName} {r.dayRate} / day, {r.hourlyRate} / hour</li>
                ))}
              </ul>
            </div>
          )}
          {isEdit && roomType.history?.length > 0 && (
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer font-medium text-foreground">Rate history</summary>
              <ul className="mt-1 flex flex-col gap-0.5">
                {roomType.history.map((r) => (
                  <li key={r.id}>{r.effectiveFrom}: {r.categoryName} {r.dayRate} / day, {r.hourlyRate} / hour</li>
                ))}
              </ul>
            </details>
          )}
        </CardContent>
      </Card>

      {submitError && <p role="alert" className="text-sm text-destructive">{submitError}</p>}
      {!readOnly && (
        <div className="flex items-center gap-2">
          <Button type="submit" disabled={pending || !online}>{pending ? "Saving..." : isEdit ? "Save changes" : "Create room type"}</Button>
          <Button type="button" variant="outline" onClick={() => router.back()}>Cancel</Button>
        </div>
      )}
    </form>
  );
}
