"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { Building } from "lucide-react";
import { createBuildingSchema, updateBuildingSchema } from "@/features/building/validations/building-validation";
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
import { createBuildingAction, updateBuildingAction } from "../actions/building-actions";
import { BuildingInfoDialog } from "./building-info-dialog";

// A Select item cannot have an empty value, so "no organization" is this word in the control and "" in the form.
const NONE = "none";
const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";

// building: the existing one when editing. options: { organizations } from buildingService.formOptions().
// readOnly: the user may see but not change it.
export function BuildingForm({ building, options, readOnly = false }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const isEdit = Boolean(building);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(isEdit ? updateBuildingSchema : createBuildingSchema),
    defaultValues: {
      name: building?.name ?? "",
      organizationId: building?.organization_id == null ? "" : String(building.organization_id),
      isActive: building ? Boolean(Number(building.is_active)) : true,
    },
  });

  const typedName = useWatch({ control, name: "name" });

  const organizationOf = (data) => (data.organizationId === "" || data.organizationId == null ? null : Number(data.organizationId));

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        if (isEdit) await unwrapAction(updateBuildingAction(building.id, { name: data.name, organizationId: organizationOf(data), isActive: data.isActive }));
        else await unwrapAction(createBuildingAction({ name: data.name, organizationId: organizationOf(data) }));
        notifySaved({ entity: "building", name: data.name, isEdit });
        router.push("/buildings");
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save building", message);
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
                <Building className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{typedName?.trim() || (isEdit ? building.name : "New building")}</CardTitle>
              <CardDescription>
                {isEdit ? ` ${building.code}` : "Name the building. Its code is generated when you save."}
              </CardDescription>
            </div>
          </div>
          <CardAction>
            <BuildingInfoDialog />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <Field className="gap-1">
            <FieldLabel htmlFor="code" className="text-xs">Code</FieldLabel>
            <Input id="code" value={building?.code ?? ""} placeholder="Generated when saved" disabled readOnly />
            {!isEdit && <FieldDescription className="text-xs">Generated automatically (BLD0001, BLD0002 ...). It cannot be changed.</FieldDescription>}
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="name" className={`text-xs ${REQUIRED}`}>Name</FieldLabel>
            <Input id="name" {...register("name")} disabled={readOnly} placeholder="Main Hospital Block" aria-invalid={Boolean(errors.name)} />
            <FieldError className="text-xs" errors={[errors.name]} />
          </Field>
          <Controller
            control={control}
            name="organizationId"
            render={({ field }) => (
              <Field className="gap-1" data-invalid={Boolean(errors.organizationId)}>
                <FieldLabel htmlFor="organizationId" className="text-xs">Organization</FieldLabel>
                <Select value={field.value || NONE} onValueChange={(v) => field.onChange(v === NONE ? "" : v)} disabled={readOnly}>
                  <SelectTrigger id="organizationId" className="w-full" aria-invalid={Boolean(errors.organizationId)}>
                    <SelectValue placeholder="Not assigned" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Not assigned</SelectItem>
                    {options.organizations.map((o) => (
                      <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription className="text-xs">The organization that owns the building. Optional.</FieldDescription>
                <FieldError className="text-xs" errors={[errors.organizationId]} />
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
            {pending ? "Saving..." : isEdit ? "Save changes" : "Create building"}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
