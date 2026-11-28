"use client";

import { useEffect } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { VERIFICATION_STATUSES, VERIFICATION_STATUS_LABELS } from "@/features/profile/lib/profile-constants";
import { saveVerificationSchema } from "@/features/profile/validations/profile-validation";
import { saveVerificationAction } from "../actions/profile-actions";
import { ProfileSection } from "./profile-section";
import { ViewGrid, ViewItem, YesNo } from "./profile-view";
import { SectionNotice } from "./section-notice";
import { ChoiceField, labelOptions } from "./profile-fields";
import { useSectionSave } from "./use-section-save";

const defaultsOf = (data) => ({
  required: Boolean(data.required),
  status: data.status ?? null,
  remarks: data.remarks ?? "",
  secondLevelRequired: Boolean(data.secondLevelRequired),
  secondLevelStatus: data.secondLevelStatus ?? null,
  secondLevelRemarks: data.secondLevelRemarks ?? "",
});

function Level({ control, register, errors, readOnly, flag, status, remarks, flagLabel, statusLabel, remarksLabel }) {
  return (
    <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <Controller
        control={control}
        name={flag}
        render={({ field }) => (
          <Field orientation="horizontal" className="self-start sm:col-span-2" data-disabled={readOnly}>
            <Checkbox id={`verification-${flag}`} checked={Boolean(field.value)} onCheckedChange={(checked) => field.onChange(checked === true)} disabled={readOnly} />
            <FieldLabel htmlFor={`verification-${flag}`} className="text-xs font-normal">{flagLabel}</FieldLabel>
          </Field>
        )}
      />
      <ChoiceField control={control} name={status} id={`verification-${status}`} label={statusLabel} options={labelOptions(VERIFICATION_STATUSES, VERIFICATION_STATUS_LABELS)} error={errors[status]} disabled={readOnly} />
      <Field className="gap-1 sm:col-span-2" data-invalid={Boolean(errors[remarks])}>
        <FieldLabel htmlFor={`verification-${remarks}`} className="text-xs">{remarksLabel}</FieldLabel>
        <Textarea id={`verification-${remarks}`} rows={2} {...register(remarks)} disabled={readOnly} aria-invalid={Boolean(errors[remarks])} />
        <FieldError className="text-xs" errors={[errors[remarks]]} />
      </Field>
    </div>
  );
}

// data: profileService.get(...).verification.
export function SectionVerification({ personId, data, readOnly = false }) {
  const { register, handleSubmit, control, reset, getValues, formState: { errors, isDirty } } = useForm({
    resolver: zodResolver(saveVerificationSchema),
    defaultValues: defaultsOf(data),
  });
  const save = useSectionSave({ save: (payload) => saveVerificationAction(personId, payload), updatedAt: data.updatedAt, isDirty });

  useEffect(() => {
    if (save.version > 0) reset(defaultsOf(data));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a changed section token resets the form, never a re-render of the page
  }, [save.version]);

  const onSubmit = (values) => save.submit(values, { onSaved: () => reset(getValues()) });

  const view = (
    <ViewGrid>
      <ViewItem label="Verification required"><YesNo value={data.required} /></ViewItem>
      <ViewItem label="Verification status">{VERIFICATION_STATUS_LABELS[data.status]}</ViewItem>
      <ViewItem label="Verification remarks" wide>{data.remarks}</ViewItem>
      <ViewItem label="Second-level verification required"><YesNo value={data.secondLevelRequired} /></ViewItem>
      <ViewItem label="Second-level status">{VERIFICATION_STATUS_LABELS[data.secondLevelStatus]}</ViewItem>
      <ViewItem label="Second-level remarks" wide>{data.secondLevelRemarks}</ViewItem>
    </ViewGrid>
  );

  return (
    <ProfileSection
      id="verification"
      title="Verification"
      description="Whether the person's background is checked, and the result of each level."
      readOnly={readOnly}
      dirty={isDirty}
      saving={save.pending}
      savedAt={save.savedAt}
      onSubmit={handleSubmit(onSubmit)}
      onCancel={() => reset(defaultsOf(data))}
      view={view}
    >
      <Level
        control={control}
        register={register}
        errors={errors}
        readOnly={readOnly}
        flag="required"
        status="status"
        remarks="remarks"
        flagLabel="Verification required"
        statusLabel="Verification status"
        remarksLabel="Verification remarks"
      />
      <Level
        control={control}
        register={register}
        errors={errors}
        readOnly={readOnly}
        flag="secondLevelRequired"
        status="secondLevelStatus"
        remarks="secondLevelRemarks"
        flagLabel="Second-level verification required"
        statusLabel="Second-level status"
        remarksLabel="Second-level remarks"
      />
      <SectionNotice conflict={save.conflict} error={save.error} onReload={save.reload} />
    </ProfileSection>
  );
}
