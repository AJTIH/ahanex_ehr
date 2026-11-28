"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { Layers } from "lucide-react";
import { createFloorSchema, updateFloorSchema } from "@/features/floor/validations/floor-validation";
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
import { createFloorAction, updateFloorAction } from "../actions/floor-actions";
import { FloorInfoDialog } from "./floor-info-dialog";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";

// floor: the existing one when editing.options: { buildings } from floorService.formOptions().
// readOnly: the user may see but not change it.
export function FloorForm({ floor, options, readOnly = false }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const isEdit = Boolean(floor);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(isEdit ? updateFloorSchema : createFloorSchema),
    defaultValues: {
      buildingId: floor ? String(floor.building_id) : (options.buildings.length === 1 ? String(options.buildings[0].id) : ""),
      name: floor?.name ?? "",
      levelNumber: floor ? Number(floor.level_number) : 0,
      isActive: floor ? Boolean(Number(floor.is_active)) : true,
    },
  });

  const typedName = useWatch({ control, name: "name" });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        if (isEdit) await unwrapAction(updateFloorAction(floor.id, { name: data.name, levelNumber: Number(data.levelNumber), isActive: data.isActive }));
        else await unwrapAction(createFloorAction({ name: data.name, buildingId: Number(data.buildingId), levelNumber: Number(data.levelNumber), }));
        notifySaved({ entity: "floor", name: data.name, isEdit });
        router.push("/floors");
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save floor", message);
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
                <Layers className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{typedName?.trim() || (isEdit ? floor.name : "New floor")}</CardTitle>
              <CardDescription>
                {isEdit ? `${floor.parent_name} · ${floor.code}` : "Choose the building it is in, then name it and give its level."}
              </CardDescription>
            </div>
          </div>
          <CardAction>
            <FloorInfoDialog />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <Controller
            control={control}
            name="buildingId"
            render={({ field }) => (
              <Field className="gap-1" data-invalid={Boolean(errors.buildingId)}>
                <FieldLabel htmlFor="buildingId" className={isEdit ? "text-xs" : `text-xs ${REQUIRED}`}>Building</FieldLabel>
                {isEdit ? (
                  <Input id="buildingId" value={floor.parent_name} disabled readOnly />
                ) : (
                  <Select value={field.value} onValueChange={field.onChange} disabled={readOnly}>
                    <SelectTrigger id="buildingId" className="w-full" aria-invalid={Boolean(errors.buildingId)}>
                      <SelectValue placeholder="Choose building" />
                    </SelectTrigger>
                    <SelectContent>
                      {options.buildings.map((p) => (
                        <SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <FieldError className="text-xs" errors={[errors.buildingId]} />
              </Field>
            )}
          />
          <Field className="gap-1">
            <FieldLabel htmlFor="code" className="text-xs">Code</FieldLabel>
            <Input id="code" value={floor?.code ?? ""} placeholder="Generated when saved" disabled readOnly />
            {!isEdit && <FieldDescription className="text-xs">Generated automatically (FLR0001, FLR0002 ...). It cannot be changed.</FieldDescription>}
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="name" className={`text-xs ${REQUIRED}`}>Name</FieldLabel>
            <Input id="name" {...register("name")} disabled={readOnly} placeholder="Ground Floor" aria-invalid={Boolean(errors.name)} />
            <FieldError className="text-xs" errors={[errors.name]} />
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.levelNumber)}>
            <FieldLabel htmlFor="levelNumber" className={`text-xs ${REQUIRED}`}>Level</FieldLabel>
            <Input id="levelNumber" type="number" {...register("levelNumber")} disabled={readOnly} aria-invalid={Boolean(errors.levelNumber)} />
            <FieldDescription className="text-xs">0 is the ground floor, 1 the first floor; basements are negative. Used to sort.</FieldDescription>
            <FieldError className="text-xs" errors={[errors.levelNumber]} />
          </Field>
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
            {pending ? "Saving..." : isEdit ? "Save changes" : "Create floor"}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
