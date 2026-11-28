"use client";

import { useState, useTransition } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Play } from "lucide-react";
import { toast } from "sonner";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { INTERVAL_MAX, INTERVAL_MIN } from "@/features/attendance/constants/attendance-constants";
import { punchSyncSettingsSchema } from "@/features/attendance/validations/punch-sync-validation";
import { requestPunchRunAction, savePunchSyncSettingsAction } from "@/features/attendance/actions/punch-sync-actions";

// On / off, how often to poll, and the first day to import, plus "Run now". `state` is status.state; `configured` says whether the ZK settings exist
// on the server (without showing them). The first day cannot change once something has been imported. Read-only without the Edit right.
export function PunchSyncSettingsForm({ state, configured, readOnly = false }) {
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [requesting, setRequesting] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const started = state.lastSourceId !== null;

  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(punchSyncSettingsSchema),
    defaultValues: { enabled: state.enabled, intervalMinutes: state.intervalMinutes, startDate: state.startDate },
  });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        await unwrapAction(savePunchSyncSettingsAction(data));
        toast.success("Punch sync settings saved");
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save the punch sync settings", message);
      }
    });
  }

  async function runNow() {
    setRequesting(true);
    try {
      await unwrapAction(requestPunchRunAction());
      toast.success("A poll was requested", { description: "The worker picks it up within about 10 seconds." });
    } catch (error) {
      notifyError("Couldn't request a poll", error?.message);
    } finally {
      setRequesting(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Settings</CardTitle>
        <CardDescription>Whether the worker copies punches from the ZK software, how often it looks, and the first day it imports.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
          <Field orientation="horizontal" className="items-center justify-between gap-3">
            <div className="flex flex-col gap-0.5">
              <FieldLabel htmlFor="punch-enabled" className="text-sm">Copy punches from the ZK software</FieldLabel>
              <FieldDescription className="text-xs">When off, the worker does nothing (Run now still works).</FieldDescription>
            </div>
            <Controller
              control={control}
              name="enabled"
              render={({ field }) => <Switch id="punch-enabled" aria-label="Copy punches from the ZK software" checked={field.value} onCheckedChange={field.onChange} disabled={readOnly} />}
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field className="gap-1" data-invalid={Boolean(errors.intervalMinutes)}>
              <FieldLabel htmlFor="punch-interval" className="text-xs">Minutes between polls</FieldLabel>
              <Input id="punch-interval" type="number" inputMode="numeric" min={INTERVAL_MIN} max={INTERVAL_MAX} disabled={readOnly} {...register("intervalMinutes")} aria-invalid={Boolean(errors.intervalMinutes)} />
              <FieldDescription className="text-xs">{INTERVAL_MIN} to {INTERVAL_MAX}. Every 2 minutes keeps the screens within a couple of minutes of the device.</FieldDescription>
              <FieldError className="text-xs" errors={[errors.intervalMinutes]} />
            </Field>
            <Field className="gap-1" data-invalid={Boolean(errors.startDate)}>
              <FieldLabel htmlFor="punch-start" className="text-xs">First day to import</FieldLabel>
              <Input id="punch-start" type="date" disabled={readOnly || started} {...register("startDate")} aria-invalid={Boolean(errors.startDate)} />
              <FieldDescription className="text-xs">{started ? "The start day cannot change after the first import." : "Punches uploaded before this day are not copied."}</FieldDescription>
              <FieldError className="text-xs" errors={[errors.startDate]} />
            </Field>
          </div>

          {submitError && <FieldError className="text-xs" errors={[{ message: submitError }]} />}
          {!online && (
            <p role="status" className="text-sm text-muted-foreground">
              You&apos;re offline — this action requires a connection.
            </p>
          )}
          {!readOnly && (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" size="sm" disabled={pending || !online}>
                {pending ? "Saving..." : "Save"}
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={requesting || !online || !configured} onClick={runNow}>
                <Play /> {requesting ? "Requesting..." : "Run now"}
              </Button>
              {!configured && <span className="text-xs text-muted-foreground">Run now needs the ZK database settings in .env.</span>}
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
