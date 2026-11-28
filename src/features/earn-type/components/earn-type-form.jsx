"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { Coins } from "lucide-react";
import { createEarnTypeSchema, updateEarnTypeSchema } from "@/features/earn-type/validations/earn-type-validation";
import { EARN_KINDS, EARN_KIND_LABELS } from "@/features/earn-type/constants/kinds";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Checkbox } from "@/components/ui/checkbox";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent } from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { createEarnTypeAction, updateEarnTypeAction } from "../actions/earn-type-actions";
import { EarnTypeInfoDialog } from "./earn-type-info-dialog";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const isOn = (value) => Boolean(Number(value));

export function EarnTypeForm({ record, readOnly = false }) {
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
    resolver: zodResolver(isEdit ? updateEarnTypeSchema : createEarnTypeSchema),
    defaultValues: {
      name: record?.name ?? "",
      kind: record?.kind ?? undefined,
      isActive: record ? isOn(record.is_active) : true,
    },
  });

  const typedName = useWatch({ control, name: "name" });
  const kind = useWatch({ control, name: "kind" });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        const payload = { name: data.name, kind: data.kind };
        if (isEdit) await unwrapAction(updateEarnTypeAction(record.id, { ...payload, isActive: data.isActive }));
        else await unwrapAction(createEarnTypeAction(payload));
        notifySaved({ entity: "earn type", name: data.name, isEdit });
        router.push("/settings/hrm/earn-types");
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save earn type", message);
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
                <Coins className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{typedName?.trim() || (isEdit ? record.name : "New earn type")}</CardTitle>
              <CardDescription>{kind ? EARN_KIND_LABELS[kind] : "Choose whether it is earned or deducted."}</CardDescription>
            </div>
          </div>
          <CardAction>
            <EarnTypeInfoDialog />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <Field className="gap-1" data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="name" className={`text-xs ${REQUIRED}`}>Name</FieldLabel>
            <Input id="name" {...register("name")} disabled={readOnly} placeholder="Earnings" aria-invalid={Boolean(errors.name)} />
            <FieldError className="text-xs" errors={[errors.name]} />
          </Field>
          <Controller
            control={control}
            name="kind"
            render={({ field }) => (
              <Field className="gap-1" data-invalid={Boolean(errors.kind)} data-disabled={readOnly}>
                <FieldLabel htmlFor="kind" className={`text-xs ${REQUIRED}`}>Kind</FieldLabel>
                <Select value={field.value ?? ""} onValueChange={field.onChange} disabled={readOnly}>
                  <SelectTrigger id="kind" className="w-full" aria-invalid={Boolean(errors.kind)}>
                    <SelectValue placeholder="Earning or deduction" />
                  </SelectTrigger>
                  <SelectContent>
                    {EARN_KINDS.map((value) => (
                      <SelectItem key={value} value={value}>{EARN_KIND_LABELS[value]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError className="text-xs" errors={[errors.kind]} />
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
            {pending ? "Saving..." : isEdit ? "Save changes" : "Create earn type"}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
