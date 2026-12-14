"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { FileStack } from "lucide-react";
import { createClinicMasterSchema, updateClinicMasterSchema } from "@/features/clinic-master/validations/clinic-master-validation";
import { getClinicMaster, clinicMasterPath } from "@/features/clinic-master/constants/clinic-masters";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { createClinicMasterAction, updateClinicMasterAction } from "../actions/clinic-master-actions";
import { ClinicMasterInfoDialog } from "./clinic-master-info-dialog";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";

// masterKey: which list (patient-categories, relationships). record: the existing row when editing.
// readOnly: the user may see but not change it. departments: [{ id, name }] for a master with a department link (Specialities).
// specialities: [{ id, name }] for a master with a speciality link (Specializations).
export function ClinicMasterForm({ masterKey, record, departments = [], specialities = [], readOnly = false }) {
  const master = getClinicMaster(masterKey);
  const online = useOnlineStatus();
  const router = useRouter();
  const isEdit = Boolean(record);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const {
    register,
    handleSubmit,
    control,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(isEdit ? updateClinicMasterSchema : createClinicMasterSchema),
    defaultValues: {
      code: record?.code ?? "",
      name: record?.name ?? "",
      flag: record ? Boolean(Number(record.flag)) : false,
      choice: record?.choice ?? master.choice?.default ?? "",
      departmentId: record?.department_id ? String(record.department_id) : "",
      specialityId: record?.speciality_id ? String(record.speciality_id) : "",
      amount: record?.amount == null ? "" : String(Number(record.amount)),
      isActive: record ? Boolean(Number(record.is_active)) : true,
    },
  });

  const typedName = useWatch({ control, name: "name" });

  function onSubmit(data) {
    setSubmitError(null);
    if (master.department && !data.departmentId) {
      setError("departmentId", { type: "validation", message: "Choose the department." });
      return;
    }
    if (master.speciality && !data.specialityId) {
      setError("specialityId", { type: "validation", message: "Choose the speciality." });
      return;
    }
    startTransition(async () => {
      try {
        const payload = {
          code: data.code,
          name: data.name,
          flag: data.flag,
          choice: data.choice,
          departmentId: data.departmentId ? Number(data.departmentId) : null,
          specialityId: data.specialityId ? Number(data.specialityId) : null,
          amount: data.amount ?? "",
        };
        if (isEdit) await unwrapAction(updateClinicMasterAction(master.key, record.id, { ...payload, isActive: data.isActive }));
        else await unwrapAction(createClinicMasterAction(master.key, payload));
        notifySaved({ entity: master.singular, name: data.name, isEdit });
        router.push(clinicMasterPath(master));
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError(`Couldn't save ${master.singular}`, message);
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
                <FileStack className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{typedName?.trim() || (isEdit ? record.name : `New ${master.singular}`)}</CardTitle>
              <CardDescription>{isEdit ? record.code : "Give it a short code and a name."}</CardDescription>
            </div>
          </div>
          <CardAction>
            <ClinicMasterInfoDialog master={master} />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <Field className="gap-1" data-invalid={Boolean(errors.code)}>
            <FieldLabel htmlFor="code" className={`text-xs ${REQUIRED}`}>Code</FieldLabel>
            <Input
              id="code"
              {...register("code")}
              disabled={readOnly}
              placeholder={master.codePlaceholder}
              autoCapitalize="characters"
              className="uppercase"
              aria-invalid={Boolean(errors.code)}
            />
            <FieldDescription className="text-xs">{master.codeHelp}</FieldDescription>
            <FieldError className="text-xs" errors={[errors.code]} />
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="name" className={`text-xs ${REQUIRED}`}>Name</FieldLabel>
            <Input id="name" {...register("name")} disabled={readOnly} placeholder={master.namePlaceholder} aria-invalid={Boolean(errors.name)} />
            <FieldError className="text-xs" errors={[errors.name]} />
          </Field>
          {master.department && (
            <Controller
              control={control}
              name="departmentId"
              render={({ field }) => (
                <Field className="gap-1 sm:col-span-2" data-invalid={Boolean(errors.departmentId)}>
                  <FieldLabel htmlFor="departmentId" className={`text-xs ${REQUIRED}`}>{master.department.label}</FieldLabel>
                  <Select value={field.value || ""} onValueChange={field.onChange} disabled={readOnly}>
                    <SelectTrigger id="departmentId" className="w-full" aria-invalid={Boolean(errors.departmentId)}>
                      <SelectValue placeholder="Choose the department" />
                    </SelectTrigger>
                    <SelectContent>
                      {departments.map((d) => (
                        <SelectItem key={d.id} value={String(d.id)}>{d.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldDescription className="text-xs">{master.department.help}</FieldDescription>
                  <FieldError className="text-xs" errors={[errors.departmentId]} />
                </Field>
              )}
            />
          )}
          {master.speciality && (
            <Controller
              control={control}
              name="specialityId"
              render={({ field }) => (
                <Field className="gap-1 sm:col-span-2" data-invalid={Boolean(errors.specialityId)}>
                  <FieldLabel htmlFor="specialityId" className={`text-xs ${REQUIRED}`}>{master.speciality.label}</FieldLabel>
                  <Select value={field.value || ""} onValueChange={field.onChange} disabled={readOnly}>
                    <SelectTrigger id="specialityId" className="w-full" aria-invalid={Boolean(errors.specialityId)}>
                      <SelectValue placeholder="Choose the speciality" />
                    </SelectTrigger>
                    <SelectContent>
                      {specialities.map((s) => (
                        <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldDescription className="text-xs">{master.speciality.help}</FieldDescription>
                  <FieldError className="text-xs" errors={[errors.specialityId]} />
                </Field>
              )}
            />
          )}
          {master.amount && (
            <Field className="gap-1 sm:col-span-2" data-invalid={Boolean(errors.amount)}>
              <FieldLabel htmlFor="amount" className="text-xs">{master.amount.label}</FieldLabel>
              <Input id="amount" inputMode="decimal" {...register("amount")} disabled={readOnly} placeholder={master.amount.placeholder} autoComplete="off" aria-invalid={Boolean(errors.amount)} />
              <FieldDescription className="text-xs">{master.amount.help}</FieldDescription>
              <FieldError className="text-xs" errors={[errors.amount]} />
            </Field>
          )}
          {master.flag && (
            <Controller
              control={control}
              name="flag"
              render={({ field }) => (
                <Field className="gap-1" data-disabled={readOnly}>
                  <Field orientation="horizontal" data-disabled={readOnly}>
                    <Checkbox id="flag" checked={field.value} onCheckedChange={(checked) => field.onChange(checked === true)} disabled={readOnly} />
                    <FieldLabel htmlFor="flag" className="text-xs font-normal">{master.flag.label}</FieldLabel>
                  </Field>
                  <FieldDescription className="text-xs">{master.flag.help}</FieldDescription>
                </Field>
              )}
            />
          )}
          {master.choice && (
            <Controller
              control={control}
              name="choice"
              render={({ field }) => (
                <Field className="gap-1.5 sm:col-span-2" data-disabled={readOnly}>
                  <FieldLabel className="text-xs">{master.choice.label}</FieldLabel>
                  <RadioGroup value={field.value} onValueChange={field.onChange} disabled={readOnly} className="flex flex-wrap gap-x-6 gap-y-2">
                    {master.choice.options.map((o) => (
                      <Field key={o.value} orientation="horizontal" className="w-auto" data-disabled={readOnly}>
                        <RadioGroupItem id={`choice-${o.value}`} value={o.value} />
                        <FieldLabel htmlFor={`choice-${o.value}`} className="text-xs font-normal">{o.label}</FieldLabel>
                      </Field>
                    ))}
                  </RadioGroup>
                  <FieldDescription className="text-xs">{master.choice.help}</FieldDescription>
                </Field>
              )}
            />
          )}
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
            {pending ? "Saving..." : isEdit ? "Save changes" : `Create ${master.singular}`}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
