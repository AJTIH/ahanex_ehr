"use client";

import { useState, useTransition } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { Percent } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { MasterInfoDialog } from "@/components/common/master-info-dialog";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { TextField } from "@/features/procedure/components/procedure-form-parts";
import { createGstRateAction, updateGstRateAction } from "../actions/gst-rate-actions";
import { GST_RATES_PATH } from "../constants/gst-rate-constants";
import { gstRateLabel, normalizeGstRate } from "../rules/gst-rate-rules";
import { createGstRateSchema, updateGstRateSchema } from "../validations/gst-rate-validation";

// gstRate: the existing row when editing. readOnly: the user may see but not change it. today: the clinic's date (the default start).
export function GstRateForm({ gstRate, today, readOnly = false }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const isEdit = Boolean(gstRate);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(isEdit ? updateGstRateSchema : createGstRateSchema),
    defaultValues: {
      rate: gstRate ? String(Number(gstRate.rate)) : "",
      effectiveFrom: gstRate?.effectiveFrom ?? today ?? "",
      effectiveTo: gstRate?.effectiveTo ?? "",
      isActive: gstRate ? gstRate.isActive : true,
    },
  });
  const typedRate = useWatch({ control, name: "rate" });
  const shownRate = isEdit ? gstRate.rate : normalizeGstRate(typedRate);

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        if (isEdit) await unwrapAction(updateGstRateAction(gstRate.id, { effectiveFrom: data.effectiveFrom, effectiveTo: data.effectiveTo, isActive: data.isActive }));
        else await unwrapAction(createGstRateAction({ rate: data.rate, effectiveFrom: data.effectiveFrom, effectiveTo: data.effectiveTo }));
        notifySaved({ entity: "GST rate", name: gstRateLabel(isEdit ? gstRate.rate : data.rate), isEdit });
        router.push(GST_RATES_PATH);
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save GST rate", message);
      }
    });
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
      <SavingOverlay show={pending} />
      <Card>
        <CardHeader className="border-b">
          <div className="flex items-center gap-3">
            <Avatar className="size-12">
              <AvatarFallback className="bg-primary/10 text-primary">
                <Percent className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{shownRate !== null ? `GST ${gstRateLabel(shownRate)}` : "New GST rate"}</CardTitle>
              <CardDescription>{isEdit ? "The rate itself cannot change; set its dates or switch it off." : "A GST % that purchase receipts may use."}</CardDescription>
            </div>
          </div>
          <CardAction>
            <MasterInfoDialog
              title="GST rates"
              whatIsIt="The GST percentages the clinic buys and sells medicines and consumables at, each with the date it applies from and, when it stops, the date it ends."
              whatItsFor="A goods receipt line can only carry a rate that is active here and in force on the day it is received; the batch keeps that rate and every sale of the batch reads it from there. GST slabs change (they were revised in September 2025), so the accountant keeps this list rather than the software. Deactivating a rate, or ending it, only stops new receipts using it: batches already received with it, and their sales, are not affected."
              example={<pre className="font-mono text-xs leading-relaxed">{"0%    from 2017-07-01   (no end)\n5%    from 2017-07-01   (no end)\n12%   from 2017-07-01   to 2025-09-21\n18%   from 2017-07-01   (no end)"}</pre>}
            />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          <TextField
            id="rate"
            label="Rate (%)"
            register={register}
            errors={errors}
            disabled={readOnly || isEdit}
            inputMode="decimal"
            placeholder="5"
            maxLength={6}
            hint={isEdit ? "Fixed once created: batches and sales keep the number." : "0 to 100, at most two decimals."}
          />
          <TextField id="effectiveFrom" label="Applies from" type="date" register={register} errors={errors} disabled={readOnly} />
          <TextField id="effectiveTo" label="Ends on" type="date" register={register} errors={errors} disabled={readOnly} required={false} hint="Leave blank while the rate is in force." />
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
            {pending ? "Saving..." : isEdit ? "Save changes" : "Create GST rate"}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
