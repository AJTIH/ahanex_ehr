"use client";

import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { Landmark } from "lucide-react";
import { updateCampusSchema } from "@/features/organization/validations/organization-validation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { updateCampusAction } from "../actions/organization-actions";
import { CampusInfoDialog } from "./organization-info-dialog";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";

// The one campus. Edit only: it cannot be added, deactivated or deleted.
export function CampusForm({ campus, readOnly = false }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(updateCampusSchema),
    defaultValues: { name: campus.name, timezone: campus.timezone },
  });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        await unwrapAction(updateCampusAction({ name: data.name, timezone: data.timezone }));
        notifySaved({ entity: "campus", name: data.name, isEdit: true });
        router.refresh();
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save campus", message);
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
                <Landmark className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{campus.name}</CardTitle>
              <CardDescription>{campus.code}</CardDescription>
            </div>
          </div>
          <CardAction>
            <CampusInfoDialog />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <Field className="gap-1">
            <FieldLabel htmlFor="code" className="text-xs">Code</FieldLabel>
            <Input id="code" value={campus.code} disabled readOnly />
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="name" className={`text-xs ${REQUIRED}`}>Name</FieldLabel>
            <Input id="name" {...register("name")} disabled={readOnly} aria-invalid={Boolean(errors.name)} />
            <FieldError className="text-xs" errors={[errors.name]} />
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.timezone)}>
            <FieldLabel htmlFor="timezone" className={`text-xs ${REQUIRED}`}>Time zone</FieldLabel>
            <Input id="timezone" {...register("timezone")} disabled={readOnly} placeholder="Asia/Kolkata" aria-invalid={Boolean(errors.timezone)} />
            <FieldDescription className="text-xs">An IANA name such as Asia/Kolkata. Times are stored in UTC.</FieldDescription>
            <FieldError className="text-xs" errors={[errors.timezone]} />
          </Field>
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
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center [&>button]:max-sm:w-full">
          <Button type="submit" disabled={pending || !online}>
            {pending ? "Saving..." : "Save changes"}
          </Button>
        </div>
      )}
    </form>
  );
}
