"use client";

import { useState, useTransition } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { Pill } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { MasterInfoDialog } from "@/components/common/master-info-dialog";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { SelectField, TextField } from "@/features/procedure/components/procedure-form-parts";
import { createItemAction, updateItemAction } from "../actions/inventory-actions";
import { UNITS, paths } from "../constants/inventory-constants";
import { createItemSchema, updateItemSchema } from "../validations/inventory-validation";

// categories: [{ id, name }]. item: the existing row when editing. readOnly: the user may see but not change it.
export function ItemForm({ categories, item, readOnly = false }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const isEdit = Boolean(item);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(isEdit ? updateItemSchema : createItemSchema),
    defaultValues: {
      code: item?.code ?? "",
      name: item?.name ?? "",
      categoryId: item ? String(item.categoryId) : "",
      unit: item?.unit ?? "",
      reorderLevel: item ? String(item.reorderLevel) : "0",
      trackExpiry: item ? item.trackExpiry : true,
      isActive: item ? item.isActive : true,
    },
  });
  const typedName = useWatch({ control, name: "name" });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        if (isEdit) await unwrapAction(updateItemAction(item.id, data));
        else await unwrapAction(createItemAction({ code: data.code, name: data.name, categoryId: data.categoryId, unit: data.unit, reorderLevel: data.reorderLevel, trackExpiry: data.trackExpiry }));
        notifySaved({ entity: "item", name: data.name, isEdit });
        router.push(paths.items);
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save item", message);
      }
    });
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
      <SavingOverlay show={pending} />
      <Card>
        <CardHeader className="border-b">
          <div className="flex items-center gap-3">
            <Avatar className="size-12">
              <AvatarFallback className="bg-primary/10 text-primary">
                <Pill className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{typedName?.trim() || (isEdit ? item.name : "New item")}</CardTitle>
              <CardDescription>{isEdit ? item.code : "A medicine or consumable the clinic keeps in stock."}</CardDescription>
            </div>
          </div>
          <CardAction>
            <MasterInfoDialog
              title="Items"
              whatIsIt="A medicine or consumable the clinic buys and keeps in stock, with the unit it is counted in and the level at which more should be ordered."
              whatItsFor="Stock is received and counted per item and per batch (batch number, expiry date, cost and MRP). The reorder level raises a low-stock alert when the total on hand falls to it or below. An item that tracks expiry needs an expiry date on every batch received. An item with stock on hand cannot be deactivated."
              example={<pre className="font-mono text-xs leading-relaxed">{"PARA500   Paracetamol 500 mg   Tablets   Tab   reorder 200   expiry: yes\nSYRG      Gauze roll          Consumables  Nos  reorder 50    expiry: no"}</pre>}
            />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <TextField id="code" label="Code" register={register} errors={errors} disabled={readOnly} className="uppercase" placeholder="PARA500" hint="2 to 15 letters, digits or hyphens." maxLength={15} />
          <TextField id="name" label="Name" register={register} errors={errors} disabled={readOnly} placeholder="Paracetamol 500 mg" />
          <SelectField id="categoryId" label="Category" control={control} errors={errors} disabled={readOnly} placeholder="Choose the category" items={categories.map((c) => ({ value: c.id, label: c.name }))} />
          <SelectField id="unit" label="Unit" control={control} errors={errors} disabled={readOnly || (isEdit && item.hasStock)} placeholder="Choose the unit" items={Object.entries(UNITS).map(([value, label]) => ({ value, label }))} hint={isEdit && item.hasStock ? "The unit cannot change once the item has stock." : undefined} />
          <TextField id="reorderLevel" label="Reorder level" register={register} errors={errors} disabled={readOnly} inputMode="numeric" hint="Low-stock alert at or below this total. 0 = no alert." />
          <Controller
            control={control}
            name="trackExpiry"
            render={({ field }) => (
              <Field className="gap-1 self-end pb-1" data-disabled={readOnly}>
                <Field orientation="horizontal" data-disabled={readOnly}>
                  <Checkbox id="trackExpiry" checked={field.value} onCheckedChange={(checked) => field.onChange(checked === true)} disabled={readOnly} />
                  <FieldLabel htmlFor="trackExpiry" className="text-xs font-normal">Has an expiry date</FieldLabel>
                </Field>
                <FieldDescription className="text-xs">Every batch received then needs an expiry date.</FieldDescription>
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
            {pending ? "Saving..." : isEdit ? "Save changes" : "Create item"}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
