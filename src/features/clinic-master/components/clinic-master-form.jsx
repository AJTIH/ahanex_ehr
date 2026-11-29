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
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { createClinicMasterAction, updateClinicMasterAction } from "../actions/clinic-master-actions";
import { ClinicMasterInfoDialog } from "./clinic-master-info-dialog";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";

// masterKey: which list (patient-categories, relationships). record: the existing row when editing.
// readOnly: the user may see but not change it.
export function ClinicMasterForm({ masterKey, record, readOnly = false }) {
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
    formState: { errors },
  } = useForm({
    resolver: zodResolver(isEdit ? updateClinicMasterSchema : createClinicMasterSchema),
    defaultValues: {
      code: record?.code ?? "",
      name: record?.name ?? "",
      flag: record ? Boolean(Number(record.flag)) : false,
      isActive: record ? Boolean(Number(record.is_active)) : true,
    },
  });

  const typedName = useWatch({ control, name: "name" });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        const payload = { code: data.code, name: data.name, flag: data.flag };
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
