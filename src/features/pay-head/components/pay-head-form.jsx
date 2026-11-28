"use client";

import { useEffect, useState, useTransition } from "react";
import { useForm, useWatch, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { HandCoins } from "lucide-react";
import { createPayHeadSchema, updatePayHeadSchema } from "@/features/pay-head/validations/pay-head-validation";
import { NATURES, NATURE_LABELS, TREATMENT_FLAGS, noTreatment } from "@/features/pay-head/constants/treatments";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Checkbox } from "@/components/ui/checkbox";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { createPayHeadAction, updatePayHeadAction } from "../actions/pay-head-actions";
import { PayHeadInfoDialog } from "./pay-head-info-dialog";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const isOn = (value) => Boolean(Number(value));

// `earnTypes` are the active earn types ({ id, name, kind }); the one a head already sits under is included even if it was deactivated since.
// The treatment checkboxes belong to an EARNING head: choosing a Deduction earn type clears and disables them (the server stores 0 as well).
export function PayHeadForm({ record, earnTypes, readOnly = false }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const isEdit = Boolean(record);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const {
    register,
    handleSubmit,
    control,
    setValue,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(isEdit ? updatePayHeadSchema : createPayHeadSchema),
    defaultValues: {
      name: record?.name ?? "",
      earnTypeId: record ? String(record.earn_type_id) : "",
      nature: record?.nature ?? "FIXED",
      ...Object.fromEntries(TREATMENT_FLAGS.map((flag) => [flag.key, record ? isOn(record[flag.column]) : false])),
      isActive: record ? isOn(record.is_active) : true,
    },
  });

  const typedName = useWatch({ control, name: "name" });
  const earnTypeId = useWatch({ control, name: "earnTypeId" });
  const type = earnTypes.find((t) => String(t.id) === String(earnTypeId));
  const deduction = type?.kind === "DEDUCTION";

  // A deduction head has no statutory treatment: clear what was ticked before the earn type changed.
  useEffect(() => {
    if (!deduction) return;
    for (const flag of TREATMENT_FLAGS) setValue(flag.key, false);
  }, [deduction, setValue]);

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        const payload = {
          name: data.name,
          earnTypeId: Number(data.earnTypeId),
          nature: data.nature,
          ...(deduction ? noTreatment() : Object.fromEntries(TREATMENT_FLAGS.map((flag) => [flag.key, data[flag.key] === true]))),
        };
        if (isEdit) await unwrapAction(updatePayHeadAction(record.id, { ...payload, isActive: data.isActive }));
        else await unwrapAction(createPayHeadAction(payload));
        notifySaved({ entity: "pay head", name: data.name, isEdit });
        router.push("/settings/hrm/pay-heads");
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save pay head", message);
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
                <HandCoins className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{typedName?.trim() || (isEdit ? record.name : "New pay head")}</CardTitle>
              <CardDescription>{type ? `${type.name} · ${deduction ? "deduction" : "earning"}` : "Choose the earn type it belongs to."}</CardDescription>
            </div>
          </div>
          <CardAction>
            <PayHeadInfoDialog />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <Field className="gap-1" data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="name" className={`text-xs ${REQUIRED}`}>Name</FieldLabel>
            <Input id="name" {...register("name")} disabled={readOnly} placeholder="Basic + DA" aria-invalid={Boolean(errors.name)} />
            <FieldError className="text-xs" errors={[errors.name]} />
          </Field>
          <Controller
            control={control}
            name="earnTypeId"
            render={({ field }) => (
              <Field className="gap-1" data-invalid={Boolean(errors.earnTypeId)} data-disabled={readOnly}>
                <FieldLabel htmlFor="earnTypeId" className={`text-xs ${REQUIRED}`}>Earn type</FieldLabel>
                <Select value={field.value ?? ""} onValueChange={field.onChange} disabled={readOnly}>
                  <SelectTrigger id="earnTypeId" className="w-full" aria-invalid={Boolean(errors.earnTypeId)}>
                    <SelectValue placeholder="Choose an earn type" />
                  </SelectTrigger>
                  <SelectContent>
                    {earnTypes.map((t) => (
                      <SelectItem key={t.id} value={String(t.id)}>{t.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError className="text-xs" errors={[errors.earnTypeId]} />
              </Field>
            )}
          />
          <Controller
            control={control}
            name="nature"
            render={({ field }) => (
              <Field className="gap-1" data-invalid={Boolean(errors.nature)} data-disabled={readOnly}>
                <FieldLabel htmlFor="nature" className={`text-xs ${REQUIRED}`}>Nature</FieldLabel>
                <Select value={field.value ?? ""} onValueChange={field.onChange} disabled={readOnly}>
                  <SelectTrigger id="nature" className="w-full" aria-invalid={Boolean(errors.nature)}>
                    <SelectValue placeholder="Fixed or variable" />
                  </SelectTrigger>
                  <SelectContent>
                    {NATURES.map((value) => (
                      <SelectItem key={value} value={value}>{NATURE_LABELS[value]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription className="text-xs">Variable heads are normally entered each month; they may still carry a standing amount.</FieldDescription>
                <FieldError className="text-xs" errors={[errors.nature]} />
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
          <FieldSet className="gap-2 sm:col-span-2">
            <FieldLegend variant="label" className="text-xs">What this earning counts toward</FieldLegend>
            {deduction && <FieldDescription className="text-xs">A deduction has no statutory treatment.</FieldDescription>}
            <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
              {TREATMENT_FLAGS.map((flag) => (
                <Controller
                  key={flag.key}
                  control={control}
                  name={flag.key}
                  render={({ field }) => (
                    <Field orientation="horizontal" className="items-start gap-2" data-disabled={readOnly || deduction}>
                      <Checkbox id={flag.key} checked={field.value === true} onCheckedChange={(checked) => field.onChange(checked === true)} disabled={readOnly || deduction} />
                      <div className="flex flex-col gap-0.5">
                        <FieldLabel htmlFor={flag.key} className="text-xs font-normal">{flag.label}</FieldLabel>
                        <FieldDescription className="text-xs">{flag.help}</FieldDescription>
                      </div>
                    </Field>
                  )}
                />
              ))}
            </div>
          </FieldSet>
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
            {pending ? "Saving..." : isEdit ? "Save changes" : "Create pay head"}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
