"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { Medal } from "lucide-react";
import { createSeniorityLevelSchema, updateSeniorityLevelSchema } from "@/features/seniority-level/validations/seniority-level-validation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Checkbox } from "@/components/ui/checkbox";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { createSeniorityLevelAction, updateSeniorityLevelAction } from "../actions/seniority-level-actions";
import { SeniorityLevelInfoDialog } from "./seniority-level-info-dialog";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const isOn = (value) => Boolean(Number(value));
// A blank number box means "not entered" (undefined, so the schema says "Enter the rank."), never 0.
const rankValue = (value) => (value === "" || value === undefined || value === null ? undefined : Number(value));

export function SeniorityLevelForm({ record, readOnly = false }) {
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
    resolver: zodResolver(isEdit ? updateSeniorityLevelSchema : createSeniorityLevelSchema),
    defaultValues: {
      name: record?.name ?? "",
      levelRank: record ? Number(record.level_rank) : undefined,
      isActive: record ? isOn(record.is_active) : true,
    },
  });

  const typedName = useWatch({ control, name: "name" });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        if (isEdit) await unwrapAction(updateSeniorityLevelAction(record.id, { name: data.name, levelRank: data.levelRank, isActive: data.isActive }));
        else await unwrapAction(createSeniorityLevelAction({ name: data.name, levelRank: data.levelRank }));
        notifySaved({ entity: "seniority level", name: data.name, isEdit });
        router.push("/settings/hrm/seniority");
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save seniority level", message);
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
                <Medal className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{typedName?.trim() || (isEdit ? record.name : "New seniority level")}</CardTitle>
              <CardDescription>A higher rank is more senior.</CardDescription>
            </div>
          </div>
          <CardAction>
            <SeniorityLevelInfoDialog />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <Field className="gap-1" data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="name" className={`text-xs ${REQUIRED}`}>Name</FieldLabel>
            <Input id="name" {...register("name")} disabled={readOnly} placeholder="Assistant Manager" aria-invalid={Boolean(errors.name)} />
            <FieldError className="text-xs" errors={[errors.name]} />
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.levelRank)}>
            <FieldLabel htmlFor="levelRank" className={`text-xs ${REQUIRED}`}>Rank</FieldLabel>
            <Input id="levelRank" type="number" inputMode="numeric" {...register("levelRank", { setValueAs: rankValue })} disabled={readOnly} aria-invalid={Boolean(errors.levelRank)} />
            <FieldDescription className="text-xs">A whole number from 1 to 1000. Leave gaps (10, 20, 30 ...) so a level can be added in between later.</FieldDescription>
            <FieldError className="text-xs" errors={[errors.levelRank]} />
          </Field>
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
            {pending ? "Saving..." : isEdit ? "Save changes" : "Create seniority level"}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
