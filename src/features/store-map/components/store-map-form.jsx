"use client";

import { useState, useTransition } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { Warehouse } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MasterInfoDialog } from "@/components/common/master-info-dialog";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { setStoreMapAction } from "../actions/store-map-actions";
import { STORE_MAP_PATH } from "../constants/store-map-constants";
import { setStoreMapSchema } from "../validations/store-map-validation";

// moduleCode / moduleLabel: the module being edited. stores: the stores it may use ([{ id, name }]).
// mapped: its current rows ([{ departmentId, isDefault }]). readOnly: the user may see but not change it.
export function StoreMapForm({ moduleCode, moduleLabel, stores, mapped = [], readOnly = false }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  // A mapped store that is no longer an active, eligible store has no checkbox; leave it out of the form and say so.
  const eligibleIds = new Set(stores.map((s) => s.id));
  const keptRows = mapped.filter((m) => eligibleIds.has(m.departmentId));
  const droppedRows = mapped.filter((m) => !eligibleIds.has(m.departmentId));
  const currentDefault = keptRows.find((m) => m.isDefault);
  const {
    handleSubmit,
    control,
    setValue,
    getValues,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(setStoreMapSchema),
    defaultValues: {
      moduleCode,
      departmentIds: keptRows.map((m) => m.departmentId),
      defaultDepartmentId: currentDefault ? String(currentDefault.departmentId) : "",
    },
  });
  const chosenIds = useWatch({ control, name: "departmentIds" }) ?? [];
  const chosen = stores.filter((s) => chosenIds.includes(s.id));

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        await unwrapAction(setStoreMapAction({ moduleCode: data.moduleCode, departmentIds: data.departmentIds, defaultDepartmentId: data.defaultDepartmentId }));
        notifySaved({ entity: "store map", name: moduleLabel, isEdit: true });
        router.push(STORE_MAP_PATH);
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save store map", message);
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
                <Warehouse className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{moduleLabel}</CardTitle>
              <CardDescription>The stores this module draws stock from, and the one it uses when none is picked.</CardDescription>
            </div>
          </div>
          <CardAction>
            <MasterInfoDialog
              title="Store map"
              whatIsIt="For each module that moves stock (Pharmacy, IP medicines, Purchase), the store or stores it works from, with one of them marked as its default."
              whatItsFor="When a module needs a store and the user has not picked one, it uses the default shown here; a user can only pick a store that is mapped to the module. Pharmacy can only use stores marked as a pharmacy. Changing the map moves no stock: stock already held stays in the store that holds it."
              example={<pre className="font-mono text-xs leading-relaxed">{"Pharmacy      Main Pharmacy (default)\nIP medicines  Main Pharmacy (default), Ward Store\nPurchase      Central Store (default)"}</pre>}
            />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
          <Controller
            control={control}
            name="departmentIds"
            render={({ field }) => (
              <Field className="gap-2" data-invalid={Boolean(errors.departmentIds)} data-disabled={readOnly}>
                <FieldLabel className="text-xs after:ml-0.5 after:text-destructive after:content-['*']">Stores</FieldLabel>
                {stores.length === 0 ? (
                  <FieldDescription className="text-xs">No active store is available for this module. Mark a department as a store first.</FieldDescription>
                ) : (
                  <div className="flex flex-col gap-2">
                    {stores.map((store) => {
                      const checked = field.value.includes(store.id);
                      return (
                        <Field key={store.id} orientation="horizontal" data-disabled={readOnly}>
                          <Checkbox
                            id={`store-${store.id}`}
                            checked={checked}
                            disabled={readOnly}
                            onCheckedChange={(next) => {
                              const ids = next === true ? [...field.value, store.id] : field.value.filter((id) => id !== store.id);
                              field.onChange(ids);
                              // The default must stay one of the chosen stores.
                              if (next !== true && String(getValues("defaultDepartmentId")) === String(store.id)) setValue("defaultDepartmentId", "");
                            }}
                          />
                          <FieldLabel htmlFor={`store-${store.id}`} className="text-xs font-normal">
                            {store.name}
                          </FieldLabel>
                        </Field>
                      );
                    })}
                  </div>
                )}
                {droppedRows.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {droppedRows.map((m) => m.departmentName ?? `Store ${m.departmentId}`).join(", ")} {droppedRows.length === 1 ? "is" : "are"} no longer an active store and
                    {droppedRows.length === 1 ? " was" : " were"} removed from this list; save to apply.
                  </p>
                )}
                <FieldError className="text-xs" errors={[errors.departmentIds]} />
              </Field>
            )}
          />
          <Controller
            control={control}
            name="defaultDepartmentId"
            render={({ field }) => {
              const value = chosen.some((s) => String(s.id) === String(field.value)) ? String(field.value) : "";
              return (
                <Field className="gap-1 self-start" data-invalid={Boolean(errors.defaultDepartmentId)} data-disabled={readOnly}>
                  <FieldLabel htmlFor="defaultDepartmentId" className="text-xs after:ml-0.5 after:text-destructive after:content-['*']">
                    Default store
                  </FieldLabel>
                  <Select value={value} onValueChange={field.onChange} disabled={readOnly || chosen.length === 0}>
                    <SelectTrigger id="defaultDepartmentId" className="w-full" aria-invalid={Boolean(errors.defaultDepartmentId)}>
                      <SelectValue placeholder="Choose the default store" />
                    </SelectTrigger>
                    <SelectContent>
                      {chosen.map((store) => (
                        <SelectItem key={store.id} value={String(store.id)}>
                          {store.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldDescription className="text-xs">One of the stores ticked on the left.</FieldDescription>
                  <FieldError className="text-xs" errors={[errors.defaultDepartmentId]} />
                </Field>
              );
            }}
          />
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
            {pending ? "Saving..." : "Save changes"}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
