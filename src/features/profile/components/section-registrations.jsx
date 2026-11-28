"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Badge } from "@/components/ui/badge";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { campusToday } from "@/features/employee/rules/termRules";
import { effectiveValidUntil, isExpired } from "@/features/profile/lib/list-rules";
import { registrationSchema } from "@/features/profile/validations/list-validation";
import { addRegistrationAction, removeRegistrationAction, restoreRegistrationAction, updateRegistrationAction } from "../actions/list-actions";
import { ProfileListSection } from "./profile-list-section";
import { ChoiceField, optionsOf } from "./profile-fields";

const defaultsOf = (row) => ({
  registrationCouncilId: row?.registrationCouncilId ?? null,
  registrationNo: row?.registrationNo ?? "",
  validUntil: row?.validUntil ?? "",
  renewalChallanNo: row?.renewalChallanNo ?? "",
  renewalValidUntil: row?.renewalValidUntil ?? "",
});

function RegistrationForm({ row, formId, disabled, onSubmit, councils }) {
  const { register, handleSubmit, control, formState: { errors } } = useForm({ resolver: zodResolver(registrationSchema), defaultValues: defaultsOf(row) });
  const text = (name, label, props = {}) => (
    <Field className="gap-1" data-invalid={Boolean(errors[name])}>
      <FieldLabel htmlFor={`registration-${name}`} className="text-xs">{label}</FieldLabel>
      <Input id={`registration-${name}`} {...register(name)} disabled={disabled} aria-invalid={Boolean(errors[name])} {...props} />
      <FieldError className="text-xs" errors={[errors[name]]} />
    </Field>
  );
  return (
    <form id={formId} onSubmit={handleSubmit(onSubmit)} noValidate className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <ChoiceField control={control} name="registrationCouncilId" id="registration-registrationCouncilId" label="Registration council" numeric options={optionsOf(councils)} error={errors.registrationCouncilId} disabled={disabled} />
      {text("registrationNo", "Registration number")}
      {text("validUntil", "Valid until", { type: "date" })}
      {text("renewalChallanNo", "Renewal challan number")}
      {text("renewalValidUntil", "Renewal valid until", { type: "date" })}
    </form>
  );
}

const nameOf = (list, id) => list.find((item) => Number(item.id) === Number(id))?.name ?? "-";

// rows: profileService.get(...).registrations; councils: the registration councils (stored deactivated ones included and marked).
// A registration whose validity ended before today is shown "Expired" (display only; alerts are a later slice).
export function SectionRegistrations({ personId, rows, councils, readOnly = false }) {
  const today = campusToday();
  const renderItem = (row) => ({
    title: nameOf(councils, row.registrationCouncilId) ?? "Council",
    lines: [
      `Registration number ${row.registrationNo}`,
      row.validUntil ? (
        <span key="valid" className="flex flex-wrap items-center gap-2">
          Valid until {row.validUntil}
          {isExpired(effectiveValidUntil(row), today) && <Badge variant="destructive">Expired</Badge>}
        </span>
      ) : null,
      row.renewalValidUntil ? `Renewal valid until ${row.renewalValidUntil}` : null,
    ],
  });
  return (
    <ProfileListSection
      id="registrations"
      title="Registrations"
      description="Council registrations of doctors, nurses and technicians."
      noun="registration"
      rows={rows}
      renderItem={renderItem}
      readOnly={readOnly}
      emptyMessage="No registrations listed yet."
      describeRow={(row) => `registration ${row.registrationNo}`}
      renderForm={(props) => <RegistrationForm key={props.row?.id ?? "new"} councils={councils} {...props} />}
      onAdd={(data) => addRegistrationAction(personId, data)}
      onUpdate={(row, data) => updateRegistrationAction(personId, row.id, data)}
      onDeactivate={(row, data) => removeRegistrationAction(personId, row.id, data)}
      onReactivate={(row, data) => restoreRegistrationAction(personId, row.id, data)}
    />
  );
}
