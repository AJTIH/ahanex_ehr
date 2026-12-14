"use client";

import { useState, useTransition } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { Truck } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { GstStateSelect } from "@/components/common/gst-state-select";
import { MasterInfoDialog } from "@/components/common/master-info-dialog";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { TextField } from "@/features/procedure/components/procedure-form-parts";
import { createSupplierAction, updateSupplierAction } from "../actions/inventory-actions";
import { paths } from "../constants/inventory-constants";
import { createSupplierSchema, updateSupplierSchema } from "../validations/inventory-validation";

// supplier: the existing row when editing. readOnly: the user may see but not change it.
export function SupplierForm({ supplier, readOnly = false }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const isEdit = Boolean(supplier);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(isEdit ? updateSupplierSchema : createSupplierSchema),
    defaultValues: {
      code: supplier?.code ?? "",
      name: supplier?.name ?? "",
      contactName: supplier?.contactName ?? "",
      mobileNo: supplier?.mobileNo ?? "",
      email: supplier?.email ?? "",
      address: supplier?.address ?? "",
      gstin: supplier?.gstin ?? "",
      pan: supplier?.pan ?? "",
      stateCode: supplier?.stateCode ?? "",
      drugLicenceNo: supplier?.drugLicenceNo ?? "",
      paymentTerms: supplier?.paymentTerms ?? "",
      isActive: supplier ? supplier.isActive : true,
    },
  });
  const typedName = useWatch({ control, name: "name" });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        const { isActive, ...fields } = data;
        if (isEdit) await unwrapAction(updateSupplierAction(supplier.id, { ...fields, isActive }));
        else await unwrapAction(createSupplierAction(fields));
        notifySaved({ entity: "supplier", name: data.name, isEdit });
        router.push(paths.suppliers);
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save supplier", message);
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
                <Truck className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <CardTitle className="truncate">{typedName?.trim() || (isEdit ? supplier.name : "New supplier")}</CardTitle>
              <CardDescription>{isEdit ? supplier.code : "Who the clinic buys stock from."}</CardDescription>
            </div>
          </div>
          <CardAction>
            <MasterInfoDialog
              title="Suppliers"
              whatIsIt="A company the clinic buys medicines and consumables from."
              whatItsFor="Every purchase receipt names the supplier and the supplier's invoice number, so the same invoice cannot be received twice and a receipt can be traced to its source. A supplier is deactivated, not deleted, so old receipts keep it."
              example={<pre className="font-mono text-xs leading-relaxed">{"MEDCO   MedCo Distributors   Mr. R. Nair   9876543210\nPHARMA  Pharma Traders       Ms. S. Iyer   9123456780"}</pre>}
            />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <TextField id="code" label="Code" register={register} errors={errors} disabled={readOnly} className="uppercase" placeholder="MEDCO" hint="2 to 10 letters, digits or hyphens." maxLength={10} />
          <TextField id="name" label="Name" register={register} errors={errors} disabled={readOnly} placeholder="MedCo Distributors" />
          <TextField id="contactName" label="Contact person" register={register} errors={errors} disabled={readOnly} required={false} />
          <TextField id="mobileNo" label="Mobile number" register={register} errors={errors} disabled={readOnly} required={false} inputMode="numeric" maxLength={15} />
          <TextField id="email" label="Email" register={register} errors={errors} disabled={readOnly} required={false} type="email" />
          <TextField id="address" label="Address" register={register} errors={errors} disabled={readOnly} required={false} maxLength={250} />
          <TextField id="gstin" label="GSTIN" register={register} errors={errors} disabled={readOnly} required={false} className="uppercase" maxLength={15} placeholder="32AABCU9603R1ZM" hint="15 characters. Leave blank if not registered." />
          <Field className="gap-1" data-invalid={Boolean(errors.stateCode)}>
            <FieldLabel htmlFor="stateCode" className="text-xs">State</FieldLabel>
            <Controller control={control} name="stateCode" render={({ field }) => (
              <GstStateSelect value={field.value} onValueChange={field.onChange} disabled={readOnly} invalid={Boolean(errors.stateCode)} />
            )} />
            <FieldDescription className="text-xs">Decides CGST + SGST (same state as the clinic) or IGST.</FieldDescription>
            <FieldError className="text-xs" errors={[errors.stateCode]} />
          </Field>
          <TextField id="pan" label="PAN" register={register} errors={errors} disabled={readOnly} required={false} className="uppercase" maxLength={10} placeholder="AABCU9603R" />
          <TextField id="drugLicenceNo" label="Drug licence number" register={register} errors={errors} disabled={readOnly} required={false} maxLength={40} />
          <TextField id="paymentTerms" label="Payment terms" register={register} errors={errors} disabled={readOnly} required={false} maxLength={60} placeholder="30 days credit" />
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
            {pending ? "Saving..." : isEdit ? "Save changes" : "Create supplier"}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          {readOnly ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}
