"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { ListChecks } from "lucide-react";
import { hrMasterFormSchema } from "@/features/hr-master/validations/hr-master-validation";
import { getHrMaster, hrMasterPath } from "@/features/hr-master/constants/hr-masters";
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
import { createHrMasterAction, updateHrMasterAction } from "../actions/hr-master-actions";
import { HrMasterInfoDialog } from "./hr-master-info-dialog";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const isOn = (value) => Boolean(Number(value));

// masterKey: which list. record: the existing row when editing. parents: the rows of the parent list ({ id, name, is_active }).
// readOnly: the user may see but not change it.
export function HrMasterForm({ masterKey, record, parents = [], readOnly = false }) {
  const master = getHrMaster(masterKey);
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
    resolver: zodResolver(hrMasterFormSchema(master, isEdit)),
    defaultValues: {
      name: record?.name ?? "",
      parentId: record?.parent_id ? Number(record.parent_id) : null,
      extra: record?.extra ?? "",
      isActive: record ? isOn(record.is_active) : true,
    },
  });

  const typedName = useWatch({ control, name: "name" });
  // New rows are offered active parents only; an existing row also keeps its current parent in the list.
  const choices = parents.filter((parent) => isOn(parent.is_active) || Number(parent.id) === Number(record?.parent_id));

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        const payload = { name: data.name, parentId: master.parent ? data.parentId : null, extra: master.extra ? data.extra || null : null };
        if (isEdit) await unwrapAction(updateHrMasterAction(master.key, record.id, { ...payload, isActive: data.isActive }));
        else await unwrapAction(createHrMasterAction(master.key, payload));
        notifySaved({ entity: master.singular, name: data.name, isEdit });
        router.push(hrMasterPath(master));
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
                <ListChecks className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{typedName?.trim() || (isEdit ? record.name : `New ${master.singular}`)}</CardTitle>
              <CardDescription>{isEdit ? master.title : `Add a ${master.singular}.`}</CardDescription>
            </div>
          </div>
          <CardAction>
            <HrMasterInfoDialog master={master} />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          {master.parent && (
            <Controller
              control={control}
              name="parentId"
              render={({ field }) => (
                <Field className="gap-1" data-invalid={Boolean(errors.parentId)} data-disabled={readOnly}>
                  <FieldLabel htmlFor="parentId" className={`text-xs ${REQUIRED}`}>{master.parent.label}</FieldLabel>
                  <Select value={field.value ? String(field.value) : ""} onValueChange={(value) => field.onChange(Number(value))} disabled={readOnly}>
                    <SelectTrigger id="parentId" className="w-full" aria-invalid={Boolean(errors.parentId)}>
                      <SelectValue placeholder={`Choose a ${master.parent.label.toLowerCase()}`} />
                    </SelectTrigger>
                    <SelectContent>
                      {choices.map((parent) => (
                        <SelectItem key={parent.id} value={String(parent.id)}>
                          {parent.name}
                          {isOn(parent.is_active) ? "" : " (inactive)"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldError className="text-xs" errors={[errors.parentId]} />
                </Field>
              )}
            />
          )}
          <Field className="gap-1" data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="name" className={`text-xs ${REQUIRED}`}>Name</FieldLabel>
            <Input id="name" {...register("name")} disabled={readOnly} placeholder={master.namePlaceholder} aria-invalid={Boolean(errors.name)} />
            <FieldError className="text-xs" errors={[errors.name]} />
          </Field>
          {master.extra && (
            <Field className="gap-1" data-invalid={Boolean(errors.extra)}>
              <FieldLabel htmlFor="extra" className="text-xs">{master.extra.label}</FieldLabel>
              <Input id="extra" {...register("extra")} disabled={readOnly} inputMode="numeric" maxLength={6} aria-invalid={Boolean(errors.extra)} />
              <FieldDescription className="text-xs">{master.extra.help}</FieldDescription>
              <FieldError className="text-xs" errors={[errors.extra]} />
            </Field>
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
