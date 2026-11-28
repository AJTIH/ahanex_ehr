"use client";

import { useEffect } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { GENDERS, GENDER_LABELS, MARITAL_STATUSES, MARITAL_STATUS_LABELS } from "@/features/profile/lib/profile-constants";
import { savePersonalSchema } from "@/features/profile/validations/profile-validation";
import { savePersonalAction } from "../actions/profile-actions";
import { ProfileSection } from "./profile-section";
import { campusToday } from "@/features/employee/rules/termRules";
import { ageFromDob } from "@/features/profile/lib/list-rules";
import { ProfileLines, dayLabel, nameOf } from "./profile-view";
import { SectionNotice } from "./section-notice";
import { ChoiceField, labelOptions, optionsOf } from "./profile-fields";
import { useSectionSave } from "./use-section-save";

const defaultsOf = (data) => ({
  dateOfBirth: data.dateOfBirth ?? "",
  gender: data.gender ?? null,
  maritalStatus: data.maritalStatus ?? null,
  spouseOrGuardian: data.spouseOrGuardian ?? "",
  bloodGroupId: data.bloodGroupId ?? null,
  religionId: data.religionId ?? null,
  nationalityId: data.nationalityId ?? null,
  gradeId: data.gradeId ?? null,
  isDoctor: Boolean(data.isDoctor),
  doctorTypeId: data.doctorTypeId ?? null,
  noticePeriodDays: data.noticePeriodDays ?? "",
  remarks: data.remarks ?? "",
});

// data: profileService.get(...).personal; masters: { bloodGroups, religions, nationalities, grades, doctorTypes } from hrMasterService.listActive.
export function SectionPersonal({ personId, data, masters, readOnly = false }) {
  const { register, handleSubmit, control, reset, getValues, formState: { errors, isDirty } } = useForm({
    resolver: zodResolver(savePersonalSchema),
    defaultValues: defaultsOf(data),
  });
  const save = useSectionSave({ save: (payload) => savePersonalAction(personId, payload), updatedAt: data.updatedAt, isDirty });

  // The page brought newer data (after Reload): start the form from it.
  useEffect(() => {
    if (save.version > 0) reset(defaultsOf(data));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a changed section token resets the form, never a re-render of the page
  }, [save.version]);

  const isDoctor = useWatch({ control, name: "isDoctor" });
  const onSubmit = (values) => save.submit(values, { onSaved: () => reset(getValues()) });

  // Written as lines of words, not as label and value boxes: "Male · Married", "Born 12 Apr 1988 (38 years)", and so on.
  const age = ageFromDob(data.dateOfBirth, campusToday());
  const notice = data.noticePeriodDays;
  const join = (parts) => parts.filter(Boolean).join(" · ");
  const view = (
    <ProfileLines
      lines={[
        { text: join([GENDER_LABELS[data.gender], MARITAL_STATUS_LABELS[data.maritalStatus]]), tone: "strong" },
        { text: data.dateOfBirth ? `Born ${dayLabel(data.dateOfBirth)}${age === null ? "" : ` (${age} ${age === 1 ? "year" : "years"})`}` : null, tone: "muted" },
        { text: data.spouseOrGuardian ? `Spouse or guardian: ${data.spouseOrGuardian}` : null },
        {
          text: join([
            nameOf(masters.bloodGroups, data.bloodGroupId) && `Blood group ${nameOf(masters.bloodGroups, data.bloodGroupId)}`,
            nameOf(masters.religions, data.religionId),
            nameOf(masters.nationalities, data.nationalityId),
          ]),
          tone: "muted",
        },
        {
          text: join([nameOf(masters.grades, data.gradeId) && `Grade ${nameOf(masters.grades, data.gradeId)}`, data.isDoctor && `Doctor${nameOf(masters.doctorTypes, data.doctorTypeId) ? ` (${nameOf(masters.doctorTypes, data.doctorTypeId)})` : ""}`]),
          tone: "muted",
        },
        { text: notice === null || notice === undefined ? null : `${notice} ${notice === 1 ? "day" : "days"} notice period`, tone: "muted" },
        { text: data.remarks },
      ]}
    />
  );

  return (
    <ProfileSection
      id="personal"
      title="Personal details"
      description="Birth, gender, family and notice period."
      readOnly={readOnly}
      dirty={isDirty}
      saving={save.pending}
      savedAt={save.savedAt}
      onSubmit={handleSubmit(onSubmit)}
      onCancel={() => reset(defaultsOf(data))}
      view={view}
    >
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field className="gap-1" data-invalid={Boolean(errors.dateOfBirth)}>
          <FieldLabel htmlFor="personal-dateOfBirth" className="text-xs">Date of birth</FieldLabel>
          <Input id="personal-dateOfBirth" type="date" {...register("dateOfBirth")} disabled={readOnly} aria-invalid={Boolean(errors.dateOfBirth)} />
          <FieldError className="text-xs" errors={[errors.dateOfBirth]} />
        </Field>
        <ChoiceField control={control} name="gender" id="personal-gender" label="Gender" options={labelOptions(GENDERS, GENDER_LABELS)} error={errors.gender} disabled={readOnly} />
        <ChoiceField control={control} name="maritalStatus" id="personal-maritalStatus" label="Marital status" options={labelOptions(MARITAL_STATUSES, MARITAL_STATUS_LABELS)} error={errors.maritalStatus} disabled={readOnly} />
        <Field className="gap-1" data-invalid={Boolean(errors.spouseOrGuardian)}>
          <FieldLabel htmlFor="personal-spouseOrGuardian" className="text-xs">Spouse or guardian name</FieldLabel>
          <Input id="personal-spouseOrGuardian" {...register("spouseOrGuardian")} disabled={readOnly} aria-invalid={Boolean(errors.spouseOrGuardian)} />
          <FieldError className="text-xs" errors={[errors.spouseOrGuardian]} />
        </Field>
        <ChoiceField control={control} name="bloodGroupId" id="personal-bloodGroupId" label="Blood group" numeric options={optionsOf(masters.bloodGroups)} error={errors.bloodGroupId} disabled={readOnly} />
        <ChoiceField control={control} name="religionId" id="personal-religionId" label="Religion" numeric options={optionsOf(masters.religions)} error={errors.religionId} disabled={readOnly} />
        <ChoiceField control={control} name="nationalityId" id="personal-nationalityId" label="Nationality" numeric options={optionsOf(masters.nationalities)} error={errors.nationalityId} disabled={readOnly} />
        <ChoiceField control={control} name="gradeId" id="personal-gradeId" label="Grade" numeric options={optionsOf(masters.grades ?? [])} error={errors.gradeId} disabled={readOnly} />
        <Controller
          control={control}
          name="isDoctor"
          render={({ field }) => (
            <Field orientation="horizontal" className="self-end pb-2">
              <Checkbox id="personal-isDoctor" checked={Boolean(field.value)} onCheckedChange={(checked) => field.onChange(checked === true)} disabled={readOnly} />
              <FieldLabel htmlFor="personal-isDoctor" className="text-xs font-normal">This employee is a doctor</FieldLabel>
            </Field>
          )}
        />
        {isDoctor && <ChoiceField control={control} name="doctorTypeId" id="personal-doctorTypeId" label="Doctor type" numeric options={optionsOf(masters.doctorTypes ?? [])} error={errors.doctorTypeId} disabled={readOnly} />}
        <Field className="gap-1" data-invalid={Boolean(errors.noticePeriodDays)}>
          <FieldLabel htmlFor="personal-noticePeriodDays" className="text-xs">Notice period (days)</FieldLabel>
          <Input id="personal-noticePeriodDays" type="number" inputMode="numeric" {...register("noticePeriodDays")} disabled={readOnly} aria-invalid={Boolean(errors.noticePeriodDays)} />
          <FieldDescription className="text-xs">Whole days, 0 to 365.</FieldDescription>
          <FieldError className="text-xs" errors={[errors.noticePeriodDays]} />
        </Field>
      </div>
      <Field className="gap-1" data-invalid={Boolean(errors.remarks)}>
        <FieldLabel htmlFor="personal-remarks" className="text-xs">Remarks</FieldLabel>
        <Textarea id="personal-remarks" rows={3} {...register("remarks")} disabled={readOnly} aria-invalid={Boolean(errors.remarks)} />
        <FieldError className="text-xs" errors={[errors.remarks]} />
      </Field>
      <SectionNotice conflict={save.conflict} error={save.error} onReload={save.reload} />
    </ProfileSection>
  );
}
