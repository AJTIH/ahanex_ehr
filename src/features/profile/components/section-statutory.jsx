"use client";

import { useEffect, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Switch } from "@/components/ui/switch";
import { Field, FieldLabel } from "@/components/ui/field";
import { unwrapAction } from "@/lib/action-result";
import { saveStatutorySchema } from "@/features/profile/validations/sensitive-validation";
import { revealStatutoryAction, saveStatutoryAction } from "../actions/sensitive-actions";
import { ProfileSection } from "./profile-section";
import { YesNo } from "./profile-view";
import { SectionNotice } from "./section-notice";
import { SensitiveField } from "./sensitive-field";
import { SensitiveSectionState } from "./sensitive-section-states";
import { useSectionSave } from "./use-section-save";

// Form key -> where the service puts it in `fields`, and the name the Reveal action wants.
const NUMBERS = [
  { key: "pan", from: "pan", reveal: "pan", label: "PAN" },
  { key: "aadhaar", from: "aadhaar", reveal: "aadhaar", label: "Aadhaar number", inputMode: "numeric" },
  { key: "passport", from: "passport", reveal: "passport", label: "Passport number" },
  { key: "licence", from: "licence", reveal: "licence", label: "Driving licence number" },
  { key: "uan", from: "uan", reveal: "uan", label: "UAN", inputMode: "numeric" },
];
// The four schemes: a status switch and a number each.
const SCHEMES = [
  { status: "pfStatus", key: "pfNo", from: "pf", reveal: "pf_no", title: "Provident fund (PF)", switchLabel: "PF applicable", label: "PF number" },
  { status: "esiStatus", key: "esiNo", from: "esi", reveal: "esi_no", title: "ESI", switchLabel: "ESI applicable", label: "ESI number" },
  { status: "npsStatus", key: "npsNo", from: "nps", reveal: "nps_no", title: "NPS", switchLabel: "NPS applicable", label: "NPS number" },
  { status: "lwfStatus", key: "lwfNo", from: "lwf", reveal: "lwf_no", title: "Labour welfare fund (LWF)", switchLabel: "LWF applicable", label: "LWF number" },
];
const NUMBER_KEYS = [...NUMBERS.map((item) => item.key), ...SCHEMES.map((item) => item.key)];
const STATUS_KEYS = SCHEMES.map((item) => item.status);

// An untouched number is `undefined` (keep); only what the person types or clears leaves the form.
// The number fields are listed with an explicit undefined ("untouched"): the form registers them, and react-hook-form calls a form dirty when its
// current values have keys the defaults lack, which would keep the section "unsaved" for ever after a save.
const UNTOUCHED = Object.fromEntries(NUMBER_KEYS.map((key) => [key, undefined]));
const defaultsOf = (fields) => ({
  ...UNTOUCHED,
  pfStatus: Boolean(fields.pf.status),
  esiStatus: Boolean(fields.esi.status),
  npsStatus: Boolean(fields.nps.status),
  lwfStatus: Boolean(fields.lwf.status),
});

const reveal = (personId) => async (field) => (await unwrapAction(revealStatutoryAction(personId, field))).value;

// data: statutoryService.get(...) — { restricted: true } | { restricted: false, updatedAt, fields } | { unavailable: true }.
export function SectionStatutory({ personId, data, readOnly = false }) {
  if (data.restricted || data.unavailable) return <SensitiveSectionState id="statutory" title="Statutory details" unavailable={Boolean(data.unavailable)} />;
  return <StatutoryForm personId={personId} data={data} readOnly={readOnly} />;
}

function StatutoryForm({ personId, data, readOnly }) {
  const { handleSubmit, control, reset, getValues, formState: { errors, isDirty } } = useForm({
    resolver: zodResolver(saveStatutorySchema),
    defaultValues: defaultsOf(data.fields),
  });
  const [fieldsKey, setFieldsKey] = useState(0); // a new key puts every number back to "untouched"
  const save = useSectionSave({ save: (payload) => saveStatutoryAction(personId, payload), updatedAt: data.updatedAt, isDirty });

  useEffect(() => {
    if (save.version > 0) {
      reset(defaultsOf(data.fields));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a changed section token resets the form, never a re-render of the page
  }, [save.version]);

  const onSubmit = () => {
    const values = getValues();
    const payload = {};
    for (const key of NUMBER_KEYS) if (values[key] !== undefined) payload[key] = values[key]; // only the edited numbers
    for (const key of STATUS_KEYS) payload[key] = Boolean(values[key]);
    save.submit(payload, {
      onSaved: () => {
        reset({ ...UNTOUCHED, pfStatus: Boolean(values.pfStatus), esiStatus: Boolean(values.esiStatus), npsStatus: Boolean(values.npsStatus), lwfStatus: Boolean(values.lwfStatus) });
        setFieldsKey((value) => value + 1);
      },
    });
  };

  const numberField = (item) => (
    <Controller
      key={item.key}
      control={control}
      name={item.key}
      render={({ field }) => (
        <SensitiveField
          key={`${item.key}-${fieldsKey}-${save.version}`}
          id={`statutory-${item.key}`}
          label={item.label}
          present={data.fields[item.from].present}
          last4={data.fields[item.from].last4}
          canEdit={!readOnly}
          revealField={item.reveal}
          onReveal={reveal(personId)}
          onChange={field.onChange}
          error={errors[item.key]}
          inputMode={item.inputMode}
        />
      )}
    />
  );

  // What the card shows: the masked numbers (with their Reveal buttons) and whether each scheme applies. The form is in the dialog.
  const viewField = (item) => (
    <SensitiveField
      key={item.key}
      id={`statutory-view-${item.key}`}
      label={item.label}
      present={data.fields[item.from].present}
      last4={data.fields[item.from].last4}
      canEdit={false}
      revealField={item.reveal}
      onReveal={reveal(personId)}
      inputMode={item.inputMode}
    />
  );
  const view = (
    <>
      <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">{NUMBERS.map(viewField)}</div>
      <div className="grid gap-3 sm:grid-cols-2">
        {SCHEMES.map((scheme) => (
          <div key={scheme.key} className="flex flex-col gap-3 rounded-xl border p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">{scheme.title}</span>
              <YesNo value={Boolean(data.fields[scheme.from].status)} />
            </div>
            {viewField(scheme)}
          </div>
        ))}
      </div>
    </>
  );

  return (
    <ProfileSection
      id="statutory"
      title="Statutory details"
      description="Identity and statutory numbers. Only the last four characters are shown until you reveal one."
      readOnly={readOnly}
      dirty={isDirty}
      saving={save.pending}
      savedAt={save.savedAt}
      onSubmit={handleSubmit(onSubmit)}
      onCancel={() => { reset(defaultsOf(data.fields)); setFieldsKey((value) => value + 1); }}
      view={view}
    >
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">{NUMBERS.map(numberField)}</div>
      <div className="grid gap-3 sm:grid-cols-2">
        {SCHEMES.map((scheme) => (
          <div key={scheme.key} className="flex flex-col gap-3 rounded-lg border p-3">
            <span className="text-sm font-medium">{scheme.title}</span>
            <Controller
              control={control}
              name={scheme.status}
              render={({ field }) => (
                <Field orientation="horizontal" className="self-start" data-disabled={readOnly}>
                  <Switch id={`statutory-${scheme.status}`} checked={Boolean(field.value)} onCheckedChange={field.onChange} disabled={readOnly} />
                  <FieldLabel htmlFor={`statutory-${scheme.status}`} className="text-xs font-normal">{scheme.switchLabel}</FieldLabel>
                </Field>
              )}
            />
            {numberField(scheme)}
          </div>
        ))}
      </div>
      <SectionNotice conflict={save.conflict} error={save.error} onReload={save.reload} />
    </ProfileSection>
  );
}
