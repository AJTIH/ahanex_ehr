"use client";

import { useState, useTransition } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { Layers } from "lucide-react";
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
import { createCategoryAction, updateCategoryAction } from "../actions/procedure-actions";
import { categoriesPath } from "../constants/procedure-constants";
import { createCategorySchema, updateCategorySchema } from "../validations/procedure-validation";
import { SelectField, TextField } from "./procedure-form-parts";

// groups: [{ id, name }]. category: the existing row when editing. readOnly: the user may see but not change it.
export function CategoryForm({ groups, category, readOnly = false }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const isEdit = Boolean(category);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(isEdit ? updateCategorySchema : createCategorySchema),
    defaultValues: {
      code: category?.code ?? "",
      name: category?.name ?? "",
      groupId: category ? String(category.groupId) : "",
      isActive: category ? category.isActive : true,
    },
  });
  const typedName = useWatch({ control, name: "name" });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        if (isEdit) await unwrapAction(updateCategoryAction(category.id, data));
        else await unwrapAction(createCategoryAction({ code: data.code, name: data.name, groupId: data.groupId }));
        notifySaved({ entity: "procedure category", name: data.name, isEdit });
        router.push(categoriesPath);
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save procedure category", message);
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
                <Layers className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{typedName?.trim() || (isEdit ? category.name : "New procedure category")}</CardTitle>
              <CardDescription>{isEdit ? category.code : "Choose the group, then give it a short code and a name."}</CardDescription>
            </div>
          </div>
          <CardAction>
            <MasterInfoDialog
              title="Procedure categories"
              whatIsIt="A smaller heading inside a procedure group, for example Nursing or Cardiology inside Procedures."
              whatItsFor="Every procedure is filed under one category, so the billing desk can find it quickly and reports can total by category. A category with active procedures cannot be deactivated, and a category that has procedures cannot move to another group."
              example={<pre className="font-mono text-xs leading-relaxed">{"Procedures  >  CARDIO   Cardiology\nProcedures  >  NURSING  Nursing\nProcedures  >  MINOR    Minor procedures"}</pre>}
            />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <SelectField
            id="groupId"
            label="Group"
            control={control}
            errors={errors}
            disabled={readOnly}
            placeholder="Choose the group"
            items={groups.map((g) => ({ value: g.id, label: g.name }))}
          />
          <TextField id="code" label="Code" register={register} errors={errors} disabled={readOnly} className="uppercase" placeholder="NURSING" hint="Short code, 2 to 10 letters or digits." />
          <TextField id="name" label="Name" register={register} errors={errors} disabled={readOnly} placeholder="Nursing" />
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
            {pending ? "Saving..." : isEdit ? "Save changes" : "Create category"}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
