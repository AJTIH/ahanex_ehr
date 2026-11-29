"use client";

import { useState, useTransition } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { updateSettingsAction } from "../actions/setting-actions";
import { settingsSchema } from "../validations/setting-validation";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";

// The general consultation settings of the clinic. `settings`: { freeRevisitDays, bookAheadDays, allowOverLimit }.
export function SettingsForm({ settings, canEdit }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm({ resolver: zodResolver(settingsSchema), defaultValues: { ...settings, freeRevisitDays: String(settings.freeRevisitDays), bookAheadDays: String(settings.bookAheadDays) } });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        await unwrapAction(updateSettingsAction(data));
        notifySaved({ entity: "consultation settings", isEdit: true });
        router.refresh();
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save settings", message);
      }
    });
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
      <SavingOverlay show={pending} />
      <Card>
        <CardHeader className="border-b">
          <CardTitle>Booking rules</CardTitle>
          <CardDescription>How far ahead a visit can be booked, how a revisit is charged, and what happens when a session is full.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <Field className="gap-1" data-invalid={Boolean(errors.freeRevisitDays)}>
            <FieldLabel htmlFor="freeRevisitDays" className={`text-xs ${REQUIRED}`}>Free revisit within (days)</FieldLabel>
            <Input id="freeRevisitDays" type="number" inputMode="numeric" min={0} max={365} {...register("freeRevisitDays")} disabled={!canEdit} aria-invalid={Boolean(errors.freeRevisitDays)} />
            <FieldDescription className="text-xs">A patient who comes back to the same doctor within this many days of the last visit pays no consultation fee. 0 = always charged.</FieldDescription>
            <FieldError className="text-xs" errors={[errors.freeRevisitDays]} />
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.bookAheadDays)}>
            <FieldLabel htmlFor="bookAheadDays" className={`text-xs ${REQUIRED}`}>Book ahead (days)</FieldLabel>
            <Input id="bookAheadDays" type="number" inputMode="numeric" min={0} max={60} {...register("bookAheadDays")} disabled={!canEdit} aria-invalid={Boolean(errors.bookAheadDays)} />
            <FieldDescription className="text-xs">How many days after today a visit can be booked. 0 = today only.</FieldDescription>
            <FieldError className="text-xs" errors={[errors.bookAheadDays]} />
          </Field>
          <Controller
            control={control}
            name="allowOverLimit"
            render={({ field }) => (
              <Field className="gap-1 sm:col-span-2" data-disabled={!canEdit}>
                <Field orientation="horizontal">
                  <Checkbox id="allowOverLimit" checked={field.value} onCheckedChange={(checked) => field.onChange(checked === true)} disabled={!canEdit} />
                  <FieldLabel htmlFor="allowOverLimit" className="text-xs font-normal">Allow a token beyond the limit of a session</FieldLabel>
                </Field>
                <FieldDescription className="text-xs">Lets a user who holds the &quot;token beyond the limit&quot; right give one more token when a session is full.</FieldDescription>
              </Field>
            )}
          />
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
      {canEdit && (
        <div>
          <Button type="submit" disabled={pending || !online}>
            {pending ? "Saving..." : "Save settings"}
          </Button>
        </div>
      )}
    </form>
  );
}
