"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { createSurgeryAction, updateSurgeryAction } from "../actions/surgery-actions";
import { SURGERY_CHARGES } from "../constants/surgery-constants";
import { createSurgerySchema, updateSurgerySchema } from "../validations/surgery-validation";
import { SurgeryInfoDialog } from "./surgery-info-dialog";

const LIST = "/settings/ip/surgeries";

// Add or edit one surgery (`surgery` null = add).
export function SurgeryForm({ surgery }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const isEdit = Boolean(surgery);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(isEdit ? updateSurgerySchema : createSurgerySchema),
    defaultValues: {
      code: surgery?.code ?? "",
      name: surgery?.name ?? "",
      isActive: surgery?.isActive ?? true,
      ...Object.fromEntries(SURGERY_CHARGES.map((c) => [c.key, surgery?.[c.key] ?? ""])),
    },
  });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        if (isEdit) await unwrapAction(updateSurgeryAction(surgery.id, data));
        else await unwrapAction(createSurgeryAction(data));
        notifySaved({ entity: "surgery", name: data.name, isEdit });
        router.push(LIST);
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save the surgery", message);
      }
    });
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
      <SavingOverlay show={pending} />
      <Card>
        <CardHeader>
          <CardTitle>Basic information</CardTitle>
          <CardAction>
            <SurgeryInfoDialog />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field className="gap-1" data-invalid={Boolean(errors.code)}>
            <FieldLabel htmlFor="code" className="text-xs">Code</FieldLabel>
            <Input id="code" {...register("code")} maxLength={10} autoComplete="off" disabled={isEdit} aria-invalid={Boolean(errors.code)} />
            <FieldError className="text-xs" errors={[errors.code]} />
          </Field>
          <Field className="gap-1 lg:col-span-2" data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="name" className="text-xs">Name</FieldLabel>
            <Input id="name" {...register("name")} maxLength={120} autoComplete="off" aria-invalid={Boolean(errors.name)} />
            <FieldError className="text-xs" errors={[errors.name]} />
          </Field>
          {SURGERY_CHARGES.map((c) => (
            <Field key={c.key} className="gap-1" data-invalid={Boolean(errors[c.key])}>
              <FieldLabel htmlFor={c.key} className="text-xs">{c.label} (₹)</FieldLabel>
              <Input id={c.key} {...register(c.key)} inputMode="decimal" autoComplete="off" placeholder="0" className="text-right tabular-nums" aria-invalid={Boolean(errors[c.key])} />
              <FieldError className="text-xs" errors={[errors[c.key]]} />
            </Field>
          ))}
          {isEdit && (
            <Controller
              control={control}
              name="isActive"
              render={({ field }) => (
                <Field orientation="horizontal" className="self-end pb-2">
                  <Checkbox id="isActive" checked={field.value} onCheckedChange={(c) => field.onChange(c === true)} />
                  <FieldLabel htmlFor="isActive" className="text-xs font-normal">Active</FieldLabel>
                </Field>
              )}
            />
          )}
        </CardContent>
      </Card>
      {submitError && <p role="alert" className="text-sm text-destructive">{submitError}</p>}
      {!online && <p role="status" className="text-sm text-muted-foreground">You&apos;re offline — this action requires a connection.</p>}
      <div className="flex items-center gap-2">
        <Button type="submit" disabled={pending || !online}>{pending ? "Saving..." : isEdit ? "Save changes" : "Create surgery"}</Button>
        <Button type="button" variant="outline" onClick={() => router.back()}>Cancel</Button>
      </div>
    </form>
  );
}
