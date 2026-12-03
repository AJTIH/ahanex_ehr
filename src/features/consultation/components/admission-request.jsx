"use client";

import { Controller, useWatch } from "react-hook-form";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ADMISSION_PRIORITIES, ADMISSION_TYPES, BED_CATEGORIES, INSURANCE_TYPES } from "../constants/consultation-constants";

const LABEL = "text-xs";
const NONE = "none";
export const emptyAdmission = (provisionalDiagnosis = "") => ({
  admissionType: "ELECTIVE",
  priority: "ROUTINE",
  departmentId: "",
  bedCategory: "GENERAL",
  provisionalDiagnosis,
  reason: "",
  expectedStayDays: "",
  insuranceType: "CASH",
  remarks: "",
});

function Choice({ control, name, label, options, errors, disabled, none }) {
  const error = errors?.admission?.[name];
  return (
    <Controller
      control={control}
      name={`admission.${name}`}
      render={({ field }) => (
        <Field className="gap-1" data-invalid={Boolean(error)}>
          <FieldLabel htmlFor={`adm-${name}`} className={LABEL}>{label}</FieldLabel>
          <Select value={field.value === "" || field.value == null ? (none ? NONE : "") : String(field.value)} onValueChange={(v) => field.onChange(v === NONE ? "" : v)} disabled={disabled}>
            <SelectTrigger id={`adm-${name}`} className="w-full" aria-invalid={Boolean(error)}>
              <SelectValue placeholder="Choose" />
            </SelectTrigger>
            <SelectContent>
              {none && <SelectItem value={NONE}>{none}</SelectItem>}
              {options.map((o) => (
                <SelectItem key={o.value} value={String(o.value)}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldError className="text-xs" errors={[error]} />
        </Field>
      )}
    />
  );
}

// The IP admission request: the doctor ticks "Admission advised" and says the type, priority, department, bed, diagnosis, reason, expected stay and how it
// is paid. It is saved with the consultation; the IP admission desk picks it up. A request already saved needs the Edit right to change or withdraw.
//   control / register / setValue / errors: from the consultation form    departments: [{ id, name }]    can: { add, edit }    saved: a request is stored
export function AdmissionRequest({ control, register, setValue, errors, departments, can, saved, firstDiagnosis }) {
  const admission = useWatch({ control, name: "admission" });
  const on = Boolean(admission);
  const locked = on && saved && !can.edit; // the stored request may not be changed by this user
  const cannotToggle = on ? saved && !can.edit : !can.add;
  const e = errors?.admission ?? {};

  return (
    <div className="flex flex-col gap-3">
      <Field orientation="horizontal">
        <Checkbox
          id="admissionOn"
          checked={on}
          disabled={cannotToggle}
          onCheckedChange={(checked) => setValue("admission", checked === true ? emptyAdmission(firstDiagnosis) : null, { shouldDirty: true })}
        />
        <FieldLabel htmlFor="admissionOn" className="text-sm font-medium">Admission advised (IP admission request)</FieldLabel>
      </Field>
      {!on && <p className="text-xs text-muted-foreground">Tick this if the patient should be admitted. The request goes to the IP admission desk when the consultation is completed.</p>}

      {on && (
        <div className="grid gap-x-3 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          <Choice control={control} name="admissionType" label="Type of admission" options={ADMISSION_TYPES} errors={errors} disabled={locked} />
          <Choice control={control} name="priority" label="Priority" options={ADMISSION_PRIORITIES} errors={errors} disabled={locked} />
          <Choice control={control} name="departmentId" label="Admitting department" options={departments.map((d) => ({ value: d.id, label: d.name }))} errors={errors} disabled={locked} none="Not specified" />
          <Choice control={control} name="bedCategory" label="Bed category" options={BED_CATEGORIES} errors={errors} disabled={locked} />
          <Choice control={control} name="insuranceType" label="Payment" options={INSURANCE_TYPES} errors={errors} disabled={locked} />
          <Field className="gap-1" data-invalid={Boolean(e.expectedStayDays)}>
            <FieldLabel htmlFor="adm-stay" className={LABEL}>Expected stay (days)</FieldLabel>
            <Input id="adm-stay" inputMode="numeric" autoComplete="off" disabled={locked} {...register("admission.expectedStayDays")} aria-invalid={Boolean(e.expectedStayDays)} />
            <FieldError className="text-xs" errors={[e.expectedStayDays]} />
          </Field>
          <Field className="gap-1 sm:col-span-2 lg:col-span-3" data-invalid={Boolean(e.provisionalDiagnosis)}>
            <FieldLabel htmlFor="adm-dx" className={`${LABEL} after:ml-0.5 after:text-destructive after:content-['*']`}>Provisional diagnosis</FieldLabel>
            <Input id="adm-dx" maxLength={250} autoComplete="off" disabled={locked} {...register("admission.provisionalDiagnosis")} aria-invalid={Boolean(e.provisionalDiagnosis)} />
            <FieldError className="text-xs" errors={[e.provisionalDiagnosis]} />
          </Field>
          <Field className="gap-1 sm:col-span-2 lg:col-span-3" data-invalid={Boolean(e.reason)}>
            <FieldLabel htmlFor="adm-reason" className={`${LABEL} after:ml-0.5 after:text-destructive after:content-['*']`}>Reason for admission</FieldLabel>
            <Textarea id="adm-reason" rows={2} maxLength={500} disabled={locked} {...register("admission.reason")} aria-invalid={Boolean(e.reason)} />
            <FieldError className="text-xs" errors={[e.reason]} />
          </Field>
          <Field className="gap-1 sm:col-span-2 lg:col-span-3" data-invalid={Boolean(e.remarks)}>
            <FieldLabel htmlFor="adm-remarks" className={LABEL}>Remarks for the admission desk</FieldLabel>
            <Textarea id="adm-remarks" rows={2} maxLength={500} disabled={locked} {...register("admission.remarks")} aria-invalid={Boolean(e.remarks)} />
            <FieldDescription className="text-xs">Optional: attender, special needs, insurance details to ask for.</FieldDescription>
            <FieldError className="text-xs" errors={[e.remarks]} />
          </Field>
        </div>
      )}
    </div>
  );
}
