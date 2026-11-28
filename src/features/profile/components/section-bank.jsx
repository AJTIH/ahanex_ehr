"use client";

import { useEffect, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Input } from "@/components/ui/input";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { unwrapAction } from "@/lib/action-result";
import { saveBankSchema } from "@/features/profile/validations/sensitive-validation";
import { revealBankAction, saveBankAction } from "../actions/sensitive-actions";
import { ProfileSection } from "./profile-section";
import { ViewGrid, ViewItem, nameOf } from "./profile-view";
import { SectionNotice } from "./section-notice";
import { ChoiceField, optionsOf } from "./profile-fields";
import { SensitiveField } from "./sensitive-field";
import { SensitiveSectionState } from "./sensitive-section-states";
import { useSectionSave } from "./use-section-save";

// The plain fields start from what is stored; the account number starts untouched (undefined = keep).
// accountNo is listed with an explicit undefined ("untouched"): the form registers it, and react-hook-form calls a form dirty when its current
// values have keys the defaults lack, which would keep the section "unsaved" for ever after a save.
const defaultsOf = (fields) => ({
  accountNo: undefined,
  bankId: fields.bankId ?? null,
  branch: fields.branch ?? "",
  ifsc: fields.ifsc ?? "",
  salaryType: fields.salaryType ?? "",
});

const revealAccount = (personId) => async (field) => (await unwrapAction(revealBankAction(personId, field))).value;

// data: bankService.get(...) — { restricted: true } | { restricted: false, updatedAt, fields } | { unavailable: true };
// banks: the active banks plus the stored one ({ id, name, inactive? }).
export function SectionBank({ personId, data, banks = [], readOnly = false }) {
  if (data.restricted || data.unavailable) return <SensitiveSectionState id="bank" title="Bank details" unavailable={Boolean(data.unavailable)} />;
  return <BankForm personId={personId} data={data} banks={banks} readOnly={readOnly} />;
}

function BankForm({ personId, data, banks, readOnly }) {
  const { register, handleSubmit, control, reset, getValues, setValue, formState: { errors, isDirty } } = useForm({
    resolver: zodResolver(saveBankSchema),
    defaultValues: defaultsOf(data.fields),
  });
  const [fieldsKey, setFieldsKey] = useState(0);
  const save = useSectionSave({ save: (payload) => saveBankAction(personId, payload), updatedAt: data.updatedAt, isDirty });

  useEffect(() => {
    if (save.version > 0) {
      reset(defaultsOf(data.fields));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a changed section token resets the form, never a re-render of the page
  }, [save.version]);

  const onSubmit = () => {
    const values = getValues();
    const payload = { bankId: values.bankId, branch: values.branch, ifsc: values.ifsc, salaryType: values.salaryType };
    if (values.accountNo !== undefined) payload.accountNo = values.accountNo; // only an edited account number
    save.submit(payload, {
      onSaved: () => {
        reset({ accountNo: undefined, bankId: values.bankId ?? null, branch: values.branch ?? "", ifsc: values.ifsc ?? "", salaryType: values.salaryType ?? "" });
        setFieldsKey((value) => value + 1);
      },
    });
  };

  const view = (
    <ViewGrid>
      <ViewItem label="Bank">{nameOf(banks, data.fields.bankId)}</ViewItem>
      <ViewItem label="Branch">{data.fields.branch}</ViewItem>
      <ViewItem label="IFSC">{data.fields.ifsc}</ViewItem>
      <ViewItem label="Salary type">{data.fields.salaryType}</ViewItem>
      <SensitiveField
        id="bank-view-accountNo"
        label="Account number"
        present={data.fields.accountNo.present}
        last4={data.fields.accountNo.last4}
        canEdit={false}
        revealField="account_no"
        onReveal={revealAccount(personId)}
        inputMode="numeric"
      />
    </ViewGrid>
  );

  return (
    <ProfileSection
      id="bank"
      title="Bank details"
      description="Where the salary is paid. Only the last four digits of the account are shown until you reveal it."
      readOnly={readOnly}
      dirty={isDirty}
      saving={save.pending}
      savedAt={save.savedAt}
      onSubmit={handleSubmit(onSubmit)}
      onCancel={() => { reset(defaultsOf(data.fields)); setFieldsKey((value) => value + 1); }}
      view={view}
    >
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
        <ChoiceField control={control} name="bankId" id="bank-bankId" label="Bank" numeric options={optionsOf(banks)} error={errors.bankId} disabled={readOnly} />
        <Field className="gap-1" data-invalid={Boolean(errors.branch)}>
          <FieldLabel htmlFor="bank-branch" className="text-xs">Branch</FieldLabel>
          <Input id="bank-branch" {...register("branch")} disabled={readOnly} aria-invalid={Boolean(errors.branch)} />
          <FieldError className="text-xs" errors={[errors.branch]} />
        </Field>
        <Field className="gap-1" data-invalid={Boolean(errors.ifsc)}>
          <FieldLabel htmlFor="bank-ifsc" className="text-xs">IFSC</FieldLabel>
          <Input
            id="bank-ifsc"
            autoComplete="off"
            maxLength={11}
            {...register("ifsc", { onBlur: (event) => setValue("ifsc", event.target.value.trim().toUpperCase(), { shouldDirty: true }) })}
            disabled={readOnly}
            aria-invalid={Boolean(errors.ifsc)}
          />
          <FieldError className="text-xs" errors={[errors.ifsc]} />
        </Field>
        <Field className="gap-1" data-invalid={Boolean(errors.salaryType)}>
          <FieldLabel htmlFor="bank-salaryType" className="text-xs">Salary type</FieldLabel>
          <Input id="bank-salaryType" {...register("salaryType")} disabled={readOnly} aria-invalid={Boolean(errors.salaryType)} />
          <FieldError className="text-xs" errors={[errors.salaryType]} />
        </Field>
        <Controller
          control={control}
          name="accountNo"
          render={({ field }) => (
            <SensitiveField
              key={`accountNo-${fieldsKey}-${save.version}`}
              id="bank-accountNo"
              label="Account number"
              present={data.fields.accountNo.present}
              last4={data.fields.accountNo.last4}
              canEdit={!readOnly}
              revealField="account_no"
              onReveal={revealAccount(personId)}
              onChange={field.onChange}
              error={errors.accountNo}
              inputMode="numeric"
            />
          )}
        />
      </div>
      <SectionNotice conflict={save.conflict} error={save.error} onReload={save.reload} />
    </ProfileSection>
  );
}
