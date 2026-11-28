"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { BadgeCheck } from "lucide-react";
import { createEmploymentCategorySchema, updateEmploymentCategorySchema } from "@/features/employment-category/validations/employment-category-validation";
import { STAGES, STAGE_LABELS } from "@/features/employment-category/constants/stages";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Checkbox } from "@/components/ui/checkbox";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { createEmploymentCategoryAction, updateEmploymentCategoryAction } from "../actions/employment-category-actions";
import { EmploymentCategoryInfoDialog } from "./employment-category-info-dialog";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const isOn = (value) => Boolean(Number(value));
// A field hidden for the chosen stage must not block saving, so it is emptied before validation.
const normalize = (values) => ({
  ...values,
  termMonths: values.stage === "PERMANENT" ? null : values.termMonths,
  maxTotalMonths: values.stage === "POST_RETIREMENT" ? values.maxTotalMonths : null,
});
// A blank number box means "not set" (null), never 0.
const monthsValue = (value) => (value === "" || value === undefined ? null : Number(value));

export function EmploymentCategoryForm({ record, readOnly = false }) {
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
    resolver: (values, context, options) => zodResolver(isEdit ? updateEmploymentCategorySchema : createEmploymentCategorySchema)(normalize(values), context, options),
    defaultValues: {
      name: record?.name ?? "",
      stage: record?.stage ?? undefined,
      termMonths: record?.term_months === null || record?.term_months === undefined ? null : Number(record.term_months),
      maxTotalMonths: record?.max_total_months === null || record?.max_total_months === undefined ? null : Number(record.max_total_months),
      hasProbation: record ? isOn(record.has_probation) : false,
      isPfEsiEligible: record ? isOn(record.is_pf_esi_eligible) : false,
      isActive: record ? isOn(record.is_active) : true,
    },
  });

  const typedName = useWatch({ control, name: "name" });
  const stage = useWatch({ control, name: "stage" });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        const payload = {
          name: data.name,
          stage: data.stage,
          termMonths: data.stage === "PERMANENT" ? null : data.termMonths,
          maxTotalMonths: data.stage === "POST_RETIREMENT" ? data.maxTotalMonths : null,
          hasProbation: data.hasProbation,
          isPfEsiEligible: data.isPfEsiEligible,
        };
        if (isEdit) await unwrapAction(updateEmploymentCategoryAction(record.id, { ...payload, isActive: data.isActive }));
        else await unwrapAction(createEmploymentCategoryAction(payload));
        notifySaved({ entity: "employment category", name: data.name, isEdit });
        router.push("/settings/hrm/categories");
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save employment category", message);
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
                <BadgeCheck className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{typedName?.trim() || (isEdit ? record.name : "New employment category")}</CardTitle>
              <CardDescription>{stage ? STAGE_LABELS[stage] : "Choose the stage and the length of one term."}</CardDescription>
            </div>
          </div>
          <CardAction>
            <EmploymentCategoryInfoDialog />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <Field className="gap-1" data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="name" className={`text-xs ${REQUIRED}`}>Name</FieldLabel>
            <Input id="name" {...register("name")} disabled={readOnly} placeholder="Contract" aria-invalid={Boolean(errors.name)} />
            <FieldError className="text-xs" errors={[errors.name]} />
          </Field>
          <Controller
            control={control}
            name="stage"
            render={({ field }) => (
              <Field className="gap-1" data-invalid={Boolean(errors.stage)} data-disabled={readOnly}>
                <FieldLabel htmlFor="stage" className={`text-xs ${REQUIRED}`}>Stage</FieldLabel>
                <Select value={field.value ?? ""} onValueChange={field.onChange} disabled={readOnly}>
                  <SelectTrigger id="stage" className="w-full" aria-invalid={Boolean(errors.stage)}>
                    <SelectValue placeholder="Choose a stage" />
                  </SelectTrigger>
                  <SelectContent>
                    {STAGES.map((value) => (
                      <SelectItem key={value} value={value}>{STAGE_LABELS[value]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError className="text-xs" errors={[errors.stage]} />
              </Field>
            )}
          />
          {stage !== "PERMANENT" && (
            <Field className="gap-1" data-invalid={Boolean(errors.termMonths)}>
              <FieldLabel htmlFor="termMonths" className={`text-xs ${REQUIRED}`}>Length of one term (months)</FieldLabel>
              <Input id="termMonths" type="number" inputMode="numeric" {...register("termMonths", { setValueAs: monthsValue })} disabled={readOnly} aria-invalid={Boolean(errors.termMonths)} />
              <FieldDescription className="text-xs">For example 12 for a contract, 6 for a post-retirement contract.</FieldDescription>
              <FieldError className="text-xs" errors={[errors.termMonths]} />
            </Field>
          )}
          {stage === "POST_RETIREMENT" && (
            <Field className="gap-1" data-invalid={Boolean(errors.maxTotalMonths)}>
              <FieldLabel htmlFor="maxTotalMonths" className="text-xs">Total limit (months)</FieldLabel>
              <Input id="maxTotalMonths" type="number" inputMode="numeric" {...register("maxTotalMonths", { setValueAs: monthsValue })} disabled={readOnly} aria-invalid={Boolean(errors.maxTotalMonths)} />
              <FieldDescription className="text-xs">The policy allows 36 months (3 years) in total; after that only consultancy.</FieldDescription>
              <FieldError className="text-xs" errors={[errors.maxTotalMonths]} />
            </Field>
          )}
          <Controller
            control={control}
            name="hasProbation"
            render={({ field }) => (
              <Field className="gap-1" data-disabled={readOnly}>
                <Field orientation="horizontal" data-disabled={readOnly}>
                  <Checkbox id="hasProbation" checked={field.value} onCheckedChange={(checked) => field.onChange(checked === true)} disabled={readOnly} />
                  <FieldLabel htmlFor="hasProbation" className="text-xs font-normal">New joiners serve probation</FieldLabel>
                </Field>
                <FieldDescription className="text-xs">Someone moving from one term to the next never serves it again.</FieldDescription>
              </Field>
            )}
          />
          <Controller
            control={control}
            name="isPfEsiEligible"
            render={({ field }) => (
              <Field orientation="horizontal" className="self-start" data-disabled={readOnly}>
                <Checkbox id="isPfEsiEligible" checked={field.value} onCheckedChange={(checked) => field.onChange(checked === true)} disabled={readOnly} />
                <FieldLabel htmlFor="isPfEsiEligible" className="text-xs font-normal">PF and ESI apply</FieldLabel>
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
            {pending ? "Saving..." : isEdit ? "Save changes" : "Create employment category"}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
