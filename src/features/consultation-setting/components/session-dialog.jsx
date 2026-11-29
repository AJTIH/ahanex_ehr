"use client";

import { useState, useTransition } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { Pencil, Plus } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { addSessionAction, updateSessionAction } from "../actions/setting-actions";
import { hhmm } from "../rules/schedule-rules";
import { sessionSchema } from "../validations/setting-validation";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";

// Add a session of the day, or change one (name, times, in use). `session` is the existing one when editing.
export function SessionDialog({ session }) {
  const isEdit = Boolean(session);
  const router = useRouter();
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const {
    register,
    handleSubmit,
    control,
    reset,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(sessionSchema),
    defaultValues: { name: session?.name ?? "", startTime: hhmm(session?.startTime ?? "09:00"), endTime: hhmm(session?.endTime ?? "13:00"), isActive: session ? session.isActive : true },
  });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        if (isEdit) await unwrapAction(updateSessionAction(session.id, data));
        else await unwrapAction(addSessionAction(data));
        notifySaved({ entity: "session", name: data.name, isEdit });
        setOpen(false);
        if (!isEdit) reset();
        router.refresh();
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save session", message);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
      <DialogTrigger asChild>
        {isEdit ? (
          <Button type="button" variant="ghost" size="icon-sm" aria-label={`Edit ${session.name}`}>
            <Pencil />
          </Button>
        ) : (
          <Button type="button" size="sm">
            <Plus /> Add session
          </Button>
        )}
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>{isEdit ? "Edit session" : "Add session"}</DialogTitle>
            <DialogDescription>A part of the day in which doctors see patients, for example Morning or Evening.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
            <Field className="gap-1 sm:col-span-2" data-invalid={Boolean(errors.name)}>
              <FieldLabel htmlFor="session-name" className={`text-xs ${REQUIRED}`}>Name</FieldLabel>
              <Input id="session-name" {...register("name")} maxLength={60} autoComplete="off" aria-invalid={Boolean(errors.name)} />
              <FieldError className="text-xs" errors={[errors.name]} />
            </Field>
            <Field className="gap-1" data-invalid={Boolean(errors.startTime)}>
              <FieldLabel htmlFor="session-start" className={`text-xs ${REQUIRED}`}>Starts at</FieldLabel>
              <Input id="session-start" type="time" {...register("startTime")} aria-invalid={Boolean(errors.startTime)} />
              <FieldError className="text-xs" errors={[errors.startTime]} />
            </Field>
            <Field className="gap-1" data-invalid={Boolean(errors.endTime)}>
              <FieldLabel htmlFor="session-end" className={`text-xs ${REQUIRED}`}>Ends at</FieldLabel>
              <Input id="session-end" type="time" {...register("endTime")} aria-invalid={Boolean(errors.endTime)} />
              <FieldError className="text-xs" errors={[errors.endTime]} />
            </Field>
            {isEdit && (
              <Controller
                control={control}
                name="isActive"
                render={({ field }) => (
                  <Field orientation="horizontal" className="sm:col-span-2">
                    <Checkbox id="session-active" checked={field.value} onCheckedChange={(checked) => field.onChange(checked === true)} />
                    <FieldLabel htmlFor="session-active" className="text-xs font-normal">In use (an unused session is not offered for booking)</FieldLabel>
                  </Field>
                )}
              />
            )}
          </div>
          {submitError && (
            <p role="alert" className="text-sm text-destructive">
              {submitError}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || !online}>
              {pending ? "Saving..." : isEdit ? "Save changes" : "Add session"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
