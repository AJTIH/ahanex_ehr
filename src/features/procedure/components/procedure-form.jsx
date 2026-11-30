"use client";

import { useMemo, useState, useTransition } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { Stethoscope } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { MasterInfoDialog } from "@/components/common/master-info-dialog";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { createProcedureAction, updateProcedureAction } from "../actions/procedure-actions";
import { proceduresPath } from "../constants/procedure-constants";
import { createProcedureSchema, updateProcedureSchema } from "../validations/procedure-validation";
import { SelectField, TextField } from "./procedure-form-parts";

// options: { groups: [{ id, name }], categories: [{ id, name, groupId }] }. procedure: the existing row when editing.
export function ProcedureForm({ options, procedure, readOnly = false }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const isEdit = Boolean(procedure);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const {
    register,
    handleSubmit,
    control,
    setValue,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(isEdit ? updateProcedureSchema : createProcedureSchema),
    defaultValues: {
      code: procedure?.code ?? "",
      name: procedure?.name ?? "",
      groupId: procedure ? String(procedure.groupId) : "",
      categoryId: procedure ? String(procedure.categoryId) : "",
      rate: procedure?.rate ?? "",
      minAmount: procedure?.minAmount ?? "",
      maxAmount: procedure?.maxAmount ?? "",
      isActive: procedure ? procedure.isActive : true,
    },
  });
  const typedName = useWatch({ control, name: "name" });
  const groupId = useWatch({ control, name: "groupId" });
  // The category list narrows to the chosen group.
  const categories = useMemo(() => options.categories.filter((c) => String(c.groupId) === String(groupId)), [options.categories, groupId]);

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        if (isEdit) await unwrapAction(updateProcedureAction(procedure.id, data));
        else await unwrapAction(createProcedureAction({ code: data.code, name: data.name, groupId: data.groupId, categoryId: data.categoryId, rate: data.rate, minAmount: data.minAmount, maxAmount: data.maxAmount }));
        notifySaved({ entity: "procedure", name: data.name, isEdit });
        router.push(proceduresPath);
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save procedure", message);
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
                <Stethoscope className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{typedName?.trim() || (isEdit ? procedure.name : "New procedure")}</CardTitle>
              <CardDescription>{isEdit ? procedure.code : "A service the clinic bills, with its rate."}</CardDescription>
            </div>
          </div>
          <CardAction>
            <MasterInfoDialog
              title="Procedures"
              whatIsIt="A service or procedure the clinic charges for, with its standard rate and the lowest and highest amount a bill may carry for it."
              whatItsFor="The billing screen picks procedures from this list and starts each line at the standard rate. The desk may change the rate on a line, but only between the lowest and the highest amount. Change the rate here when the price list changes: bills already saved keep the rate they were issued at."
              example={<pre className="font-mono text-xs leading-relaxed">{"ECG            Cardiology   rate 250   min 200   max 300\nDressing       Nursing      rate 300   min 200   max 400\nMinor Procedure Minor       rate 1000  min 800   max 1500"}</pre>}
            />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <TextField id="code" label="Code" register={register} errors={errors} disabled={readOnly} className="uppercase" placeholder="ECG" hint="Short code, 2 to 10 letters or digits." />
          <TextField id="name" label="Name" register={register} errors={errors} disabled={readOnly} placeholder="ECG" />
          <SelectField
            id="groupId"
            label="Group"
            control={control}
            errors={errors}
            disabled={readOnly}
            placeholder="Choose the group"
            items={options.groups.map((g) => ({ value: g.id, label: g.name }))}
            onChange={() => setValue("categoryId", "")}
          />
          <SelectField
            id="categoryId"
            label="Category"
            control={control}
            errors={errors}
            disabled={readOnly || !groupId}
            placeholder={groupId ? "Choose the category" : "Choose the group first"}
            items={categories.map((c) => ({ value: c.id, label: c.name }))}
          />
          <TextField id="rate" label="Rate (₹)" register={register} errors={errors} disabled={readOnly} inputMode="decimal" placeholder="250" hint="The standard rate. You can change it here at any time." />
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
            <TextField id="minAmount" label="Min amount (₹)" register={register} errors={errors} disabled={readOnly} inputMode="decimal" placeholder="200" />
            <TextField id="maxAmount" label="Max amount (₹)" register={register} errors={errors} disabled={readOnly} inputMode="decimal" placeholder="300" />
          </div>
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
            {pending ? "Saving..." : isEdit ? "Save changes" : "Create procedure"}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
