"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { BadgeCheck } from "lucide-react";
import { createDesignationSchema, updateDesignationSchema } from "@/features/designation/validations/designation-validation";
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
import { createDesignationAction, updateDesignationAction } from "../actions/designation-actions";
import { DesignationInfoDialog } from "./designation-info-dialog";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";
const NO_LEVEL = "none"; // a Select item cannot have an empty value, so "no level" is this word on screen and null on the wire
const levelOf = (data) => (data.seniorityLevelId ? Number(data.seniorityLevelId) : null);

// designation: the existing one when editing. options: { organizations, seniorityLevels } from designationService.formOptions().
// readOnly: the user may see but not change it.
export function DesignationForm({ designation, options, readOnly = false }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const isEdit = Boolean(designation);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(isEdit ? updateDesignationSchema : createDesignationSchema),
    defaultValues: {
      organizationId: designation ? String(designation.organization_id) : (options.organizations.length === 1 ? String(options.organizations[0].id) : ""),
      name: designation?.name ?? "",
      seniorityLevelId: designation?.seniority_level_id ? String(designation.seniority_level_id) : "", // "" = no level
      isActive: designation ? Boolean(Number(designation.is_active)) : true,
    },
  });

  const typedName = useWatch({ control, name: "name" });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        if (isEdit) await unwrapAction(updateDesignationAction(designation.id, { name: data.name, isActive: data.isActive, seniorityLevelId: levelOf(data) }));
        else await unwrapAction(createDesignationAction({ name: data.name, organizationId: Number(data.organizationId), seniorityLevelId: levelOf(data) }));
        notifySaved({ entity: "designation", name: data.name, isEdit });
        router.push("/designations");
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save designation", message);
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
              <CardTitle className="truncate">{typedName?.trim() || (isEdit ? designation.name : "New designation")}</CardTitle>
              <CardDescription>
                {isEdit ? `${designation.organization_name} · ${designation.code}` : "Choose the organization it belongs to, then name it."}
              </CardDescription>
            </div>
          </div>
          <CardAction>
            <DesignationInfoDialog />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <Controller
            control={control}
            name="organizationId"
            render={({ field }) => (
              <Field className="gap-1" data-invalid={Boolean(errors.organizationId)}>
                <FieldLabel htmlFor="organizationId" className={isEdit ? "text-xs" : `text-xs ${REQUIRED}`}>Organization</FieldLabel>
                {isEdit ? (
                  <Input id="organizationId" value={designation.organization_name} disabled readOnly />
                ) : (
                  <Select value={field.value} onValueChange={field.onChange} disabled={readOnly}>
                    <SelectTrigger id="organizationId" className="w-full" aria-invalid={Boolean(errors.organizationId)}>
                      <SelectValue placeholder="Choose organization" />
                    </SelectTrigger>
                    <SelectContent>
                      {options.organizations.map((o) => (
                        <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <FieldError className="text-xs" errors={[errors.organizationId]} />
              </Field>
            )}
          />
          <Field className="gap-1">
            <FieldLabel htmlFor="code" className="text-xs">Code</FieldLabel>
            <Input id="code" value={designation?.code ?? ""} placeholder="Generated when saved" disabled readOnly />
            {!isEdit && <FieldDescription className="text-xs">Generated automatically (DSG0001, DSG0002 ...). It cannot be changed.</FieldDescription>}
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="name" className={`text-xs ${REQUIRED}`}>Name</FieldLabel>
            <Input id="name" {...register("name")} disabled={readOnly} placeholder="Staff Nurse" aria-invalid={Boolean(errors.name)} />
            <FieldError className="text-xs" errors={[errors.name]} />
          </Field>
          <Controller
            control={control}
            name="seniorityLevelId"
            render={({ field }) => (
              <Field className="gap-1" data-invalid={Boolean(errors.seniorityLevelId)} data-disabled={readOnly}>
                <FieldLabel htmlFor="seniorityLevelId" className="text-xs">Seniority level</FieldLabel>
                <Select value={field.value || NO_LEVEL} onValueChange={(value) => field.onChange(value === NO_LEVEL ? "" : value)} disabled={readOnly}>
                  <SelectTrigger id="seniorityLevelId" className="w-full" aria-invalid={Boolean(errors.seniorityLevelId)}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_LEVEL}>No level</SelectItem>
                    {(options.seniorityLevels ?? []).map((level) => (
                      <SelectItem key={level.id} value={String(level.id)}>{level.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription className="text-xs">Optional. A designation with no level counts as not senior.</FieldDescription>
                <FieldError className="text-xs" errors={[errors.seniorityLevelId]} />
              </Field>
            )}
          />
          {isEdit && (
            <Controller
              control={control}
              name="isActive"
              render={({ field }) => (
                <Field orientation="horizontal" className="self-end pb-2" data-disabled={readOnly}>
                  <Checkbox
                    id="isActive"
                    checked={field.value}
                    onCheckedChange={(checked) => field.onChange(checked === true)}
                    disabled={readOnly}
                  />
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
            {pending ? "Saving..." : isEdit ? "Save changes" : "Create designation"}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
