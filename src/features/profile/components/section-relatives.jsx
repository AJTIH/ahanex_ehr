"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Badge } from "@/components/ui/badge";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { campusToday } from "@/features/employee/rules/termRules";
import { GENDERS, GENDER_LABELS } from "@/features/profile/lib/profile-constants";
import { ageFromDob } from "@/features/profile/lib/list-rules";
import { relativeSchema } from "@/features/profile/validations/list-validation";
import { addRelativeAction, removeRelativeAction, restoreRelativeAction, updateRelativeAction } from "../actions/list-actions";
import { ProfileListSection } from "./profile-list-section";
import { ChoiceField, labelOptions } from "./profile-fields";

const defaultsOf = (row) => ({
  relation: row?.relation ?? "",
  name: row?.name ?? "",
  sex: row?.sex ?? null,
  dateOfBirth: row?.dateOfBirth ?? "",
  approxAge: row?.approxAge ?? "",
  mobile: row?.mobile ?? "",
  address: row?.address ?? "",
  mrdNumber: row?.mrdNumber ?? "",
});

function RelativeForm({ row, formId, disabled, onSubmit }) {
  const { register, handleSubmit, control, formState: { errors } } = useForm({ resolver: zodResolver(relativeSchema), defaultValues: defaultsOf(row) });
  const text = (name, label, props = {}) => (
    <Field className="gap-1" data-invalid={Boolean(errors[name])}>
      <FieldLabel htmlFor={`relative-${name}`} className="text-xs">{label}</FieldLabel>
      <Input id={`relative-${name}`} {...register(name)} disabled={disabled} aria-invalid={Boolean(errors[name])} {...props} />
      <FieldError className="text-xs" errors={[errors[name]]} />
    </Field>
  );
  return (
    <form id={formId} onSubmit={handleSubmit(onSubmit)} noValidate className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      {text("relation", "Relation", { placeholder: "Mother, spouse, son..." })}
      {text("name", "Name")}
      <Field className="gap-1" data-invalid={Boolean(errors.mrdNumber)}>
        <FieldLabel htmlFor="relative-mrdNumber" className="text-xs">MRD number (hospital patient)</FieldLabel>
        <Input id="relative-mrdNumber" {...register("mrdNumber")} disabled={disabled} aria-invalid={Boolean(errors.mrdNumber)} />
        <FieldDescription className="text-xs">Type the number as printed on the patient card. It is not checked against the hospital system.</FieldDescription>
        <FieldError className="text-xs" errors={[errors.mrdNumber]} />
      </Field>
      <ChoiceField control={control} name="sex" id="relative-sex" label="Sex" options={labelOptions(GENDERS, GENDER_LABELS)} error={errors.sex} disabled={disabled} />
      {text("dateOfBirth", "Date of birth", { type: "date" })}
      <Field className="gap-1" data-invalid={Boolean(errors.approxAge)}>
        <FieldLabel htmlFor="relative-approxAge" className="text-xs">Approximate age</FieldLabel>
        <Input id="relative-approxAge" type="number" inputMode="numeric" {...register("approxAge")} disabled={disabled} aria-invalid={Boolean(errors.approxAge)} />
        <FieldDescription className="text-xs">Only when the date of birth is not known.</FieldDescription>
        <FieldError className="text-xs" errors={[errors.approxAge]} />
      </Field>
      {text("mobile", "Mobile")}
      <Field className="gap-1 sm:col-span-2" data-invalid={Boolean(errors.address)}>
        <FieldLabel htmlFor="relative-address" className="text-xs">Address</FieldLabel>
        <Textarea id="relative-address" rows={2} {...register("address")} disabled={disabled} aria-invalid={Boolean(errors.address)} />
        <FieldError className="text-xs" errors={[errors.address]} />
      </Field>
    </form>
  );
}

// The age shown for a row: exact from the date of birth, or "about N" when only an approximate age is known.
export function relativeAge(row, today = campusToday()) {
  const exact = ageFromDob(row.dateOfBirth, today);
  if (exact !== null) return `${exact} yrs`;
  return row.approxAge === null || row.approxAge === undefined ? "-" : `about ${row.approxAge} yrs`;
}

// An entry: the name, then "relation | age", then the MRD number (with its badge) and the mobile number.
const renderItem = (row) => ({
  title: row.name,
  lines: [
    [row.relation, relativeAge(row)].filter((part) => part && part !== "-").join(" | "),
    <span key="mrd" className="flex flex-wrap items-center gap-2">
      MRD {row.mrdNumber}
      {!row.mrdVerified && <Badge variant="outline">Not verified</Badge>}
      {row.mobile && <span>· {row.mobile}</span>}
    </span>,
  ],
});

// rows: profileService.get(...).relatives (active and removed).
export function SectionRelatives({ personId, rows, readOnly = false }) {
  return (
    <ProfileListSection
      id="relatives"
      title="Relatives (hospital patients)"
      description="Family members who are registered as patients of the hospital."
      noun="relative"
      rows={rows}
      renderItem={renderItem}
      readOnly={readOnly}
      emptyMessage="No relatives listed yet."
      describeRow={(row) => `relative ${row.name}`}
      renderForm={(props) => <RelativeForm key={props.row?.id ?? "new"} {...props} />}
      onAdd={(data) => addRelativeAction(personId, data)}
      onUpdate={(row, data) => updateRelativeAction(personId, row.id, data)}
      onDeactivate={(row, data) => removeRelativeAction(personId, row.id, data)}
      onReactivate={(row, data) => restoreRelativeAction(personId, row.id, data)}
    />
  );
}
