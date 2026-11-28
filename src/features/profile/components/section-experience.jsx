"use client";

import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { totalYears } from "@/features/profile/lib/list-rules";
import { experienceSchema } from "@/features/profile/validations/list-validation";
import { addExperienceAction, removeExperienceAction, restoreExperienceAction, updateExperienceAction } from "../actions/list-actions";
import { ProfileListSection } from "./profile-list-section";

const defaultsOf = (row) => ({
  institution: row?.institution ?? "",
  isOwnHospital: row?.isOwnHospital ?? false,
  designation: row?.designation ?? "",
  fromOn: row?.fromOn ?? "",
  toOn: row?.toOn ?? "",
});

function ExperienceForm({ row, formId, disabled, onSubmit }) {
  const { register, handleSubmit, control, formState: { errors } } = useForm({ resolver: zodResolver(experienceSchema), defaultValues: defaultsOf(row) });
  const text = (name, label, props = {}) => (
    <Field className="gap-1" data-invalid={Boolean(errors[name])}>
      <FieldLabel htmlFor={`experience-${name}`} className="text-xs">{label}</FieldLabel>
      <Input id={`experience-${name}`} {...register(name)} disabled={disabled} aria-invalid={Boolean(errors[name])} {...props} />
      <FieldError className="text-xs" errors={[errors[name]]} />
    </Field>
  );
  return (
    <form id={formId} onSubmit={handleSubmit(onSubmit)} noValidate className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      {text("institution", "Institution")}
      {text("designation", "Designation")}
      {text("fromOn", "From", { type: "date" })}
      <Field className="gap-1" data-invalid={Boolean(errors.toOn)}>
        <FieldLabel htmlFor="experience-toOn" className="text-xs">To</FieldLabel>
        <Input id="experience-toOn" type="date" {...register("toOn")} disabled={disabled} aria-invalid={Boolean(errors.toOn)} />
        <FieldDescription className="text-xs">Leave empty if the person still works there.</FieldDescription>
        <FieldError className="text-xs" errors={[errors.toOn]} />
      </Field>
      <Controller
        control={control}
        name="isOwnHospital"
        render={({ field }) => (
          <Field orientation="horizontal" className="items-center gap-2 sm:col-span-2">
            <Checkbox id="experience-isOwnHospital" checked={Boolean(field.value)} onCheckedChange={(checked) => field.onChange(checked === true)} disabled={disabled} />
            <FieldLabel htmlFor="experience-isOwnHospital" className="text-xs">This was at our own hospital</FieldLabel>
          </Field>
        )}
      />
    </form>
  );
}

const period = (row) => {
  if (!row.fromOn && !row.toOn) return "-";
  return `${row.fromOn ?? "?"} to ${row.toOn ?? "present"}`;
};
const years = (row) => {
  const total = row.totalYears ?? totalYears(row.fromOn, row.toOn);
  return total === null || total === undefined ? "-" : `${total} yrs`;
};

const renderItem = (row) => ({
  title: row.designation || row.institution,
  lines: [
    row.designation ? row.institution : null,
    [period(row) === "-" ? null : period(row), years(row) === "-" ? null : years(row)].filter(Boolean).join(" | "),
  ],
});

// rows: profileService.get(...).experience. There is no previous-salary column anywhere (owner decision).
export function SectionExperience({ personId, rows, readOnly = false }) {
  return (
    <ProfileListSection
      id="experience"
      title="Experience"
      description="Earlier work: institution, designation and period."
      noun="experience"
      rows={rows}
      renderItem={renderItem}
      readOnly={readOnly}
      emptyMessage="No earlier experience listed yet."
      describeRow={(row) => `experience at ${row.institution}`}
      renderForm={(props) => <ExperienceForm key={props.row?.id ?? "new"} {...props} />}
      onAdd={(data) => addExperienceAction(personId, data)}
      onUpdate={(row, data) => updateExperienceAction(personId, row.id, data)}
      onDeactivate={(row, data) => removeExperienceAction(personId, row.id, data)}
      onReactivate={(row, data) => restoreExperienceAction(personId, row.id, data)}
    />
  );
}
