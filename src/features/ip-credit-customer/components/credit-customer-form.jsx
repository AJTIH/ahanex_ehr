"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { createCreditCustomerAction, updateCreditCustomerAction } from "../actions/credit-customer-actions";
import { CUSTOMER_TYPES } from "../constants/credit-customer-constants";
import { createCreditCustomerSchema, updateCreditCustomerSchema } from "../validations/credit-customer-validation";
import { CreditCustomerInfoDialog } from "./credit-customer-info-dialog";

const LIST = "/settings/ip/credit-customers";

// Add or edit one credit customer (`customer` null = add).
export function CreditCustomerForm({ customer }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const isEdit = Boolean(customer);
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(isEdit ? updateCreditCustomerSchema : createCreditCustomerSchema),
    defaultValues: {
      code: customer?.code ?? "",
      name: customer?.name ?? "",
      customerType: customer?.customerType ?? undefined,
      contactPerson: customer?.contactPerson ?? "",
      phone: customer?.phone ?? "",
      isActive: customer?.isActive ?? true,
    },
  });

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        if (isEdit) await unwrapAction(updateCreditCustomerAction(customer.id, data));
        else await unwrapAction(createCreditCustomerAction(data));
        notifySaved({ entity: "credit customer", name: data.name, isEdit });
        router.push(LIST);
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save the credit customer", message);
      }
    });
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
      <SavingOverlay show={pending} />
      <Card>
        <CardHeader>
          <CardTitle>Basic information</CardTitle>
          <CardAction>
            <CreditCustomerInfoDialog />
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field className="gap-1" data-invalid={Boolean(errors.code)}>
            <FieldLabel htmlFor="code" className="text-xs">Code</FieldLabel>
            <Input id="code" {...register("code")} maxLength={10} autoComplete="off" disabled={isEdit} aria-invalid={Boolean(errors.code)} />
            <FieldError className="text-xs" errors={[errors.code]} />
          </Field>
          <Field className="gap-1 lg:col-span-2" data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="name" className="text-xs">Name</FieldLabel>
            <Input id="name" {...register("name")} maxLength={120} autoComplete="off" aria-invalid={Boolean(errors.name)} />
            <FieldError className="text-xs" errors={[errors.name]} />
          </Field>
          <Controller
            control={control}
            name="customerType"
            render={({ field }) => (
              <Field className="gap-1" data-invalid={Boolean(errors.customerType)}>
                <FieldLabel htmlFor="customerType" className="text-xs">Type</FieldLabel>
                <Select value={field.value ?? ""} onValueChange={field.onChange}>
                  <SelectTrigger id="customerType" className="w-full" aria-invalid={Boolean(errors.customerType)}>
                    <SelectValue placeholder="Choose the type" />
                  </SelectTrigger>
                  <SelectContent>
                    {CUSTOMER_TYPES.map((t) => (
                      <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError className="text-xs" errors={[errors.customerType]} />
              </Field>
            )}
          />
          <Field className="gap-1" data-invalid={Boolean(errors.contactPerson)}>
            <FieldLabel htmlFor="contactPerson" className="text-xs">Contact person (optional)</FieldLabel>
            <Input id="contactPerson" {...register("contactPerson")} maxLength={80} autoComplete="off" aria-invalid={Boolean(errors.contactPerson)} />
            <FieldError className="text-xs" errors={[errors.contactPerson]} />
          </Field>
          <Field className="gap-1" data-invalid={Boolean(errors.phone)}>
            <FieldLabel htmlFor="phone" className="text-xs">Phone (optional)</FieldLabel>
            <Input id="phone" {...register("phone")} maxLength={20} inputMode="tel" autoComplete="off" aria-invalid={Boolean(errors.phone)} />
            <FieldError className="text-xs" errors={[errors.phone]} />
          </Field>
          {isEdit && (
            <Controller
              control={control}
              name="isActive"
              render={({ field }) => (
                <Field orientation="horizontal" className="self-end pb-2">
                  <Checkbox id="isActive" checked={field.value} onCheckedChange={(c) => field.onChange(c === true)} />
                  <FieldLabel htmlFor="isActive" className="text-xs font-normal">Active</FieldLabel>
                </Field>
              )}
            />
          )}
        </CardContent>
      </Card>
      {submitError && <p role="alert" className="text-sm text-destructive">{submitError}</p>}
      {!online && <p role="status" className="text-sm text-muted-foreground">You&apos;re offline — this action requires a connection.</p>}
      <div className="flex items-center gap-2">
        <Button type="submit" disabled={pending || !online}>{pending ? "Saving..." : isEdit ? "Save changes" : "Create credit customer"}</Button>
        <Button type="button" variant="outline" onClick={() => router.back()}>Cancel</Button>
      </div>
    </form>
  );
}
