"use client";

import { useEffect } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { LANGUAGE_CODES, LANGUAGE_LABELS } from "@/features/profile/lib/profile-constants";
import { saveLanguagesSchema } from "@/features/profile/validations/profile-validation";
import { saveLanguagesAction } from "../actions/profile-actions";
import { ProfileSection } from "./profile-section";
import { SectionNotice } from "./section-notice";
import { useSectionSave } from "./use-section-save";

const OTHER_INDEX = LANGUAGE_CODES.indexOf("OTHER");
const ABILITIES = [
  ["canRead", "Read"],
  ["canWrite", "Write"],
  ["canSpeak", "Speak"],
];
const known = (row) => Boolean(row?.canRead || row?.canWrite || row?.canSpeak);

// Every fixed language has a row in the form, ticked or not; data.languages holds only the ones the person knows.
const defaultsOf = (data) => ({
  languages: LANGUAGE_CODES.map((code) => {
    const stored = data.languages.find((row) => row.code === code);
    return { code, otherName: stored?.otherName ?? "", canRead: Boolean(stored?.canRead), canWrite: Boolean(stored?.canWrite), canSpeak: Boolean(stored?.canSpeak) };
  }),
});

// A language with nothing ticked is not a language the person knows: it is left out before the rules run (the server drops it too),
// so an untouched "Other" row never asks for a name.
const onlyKnown = (values) => ({ ...values, languages: (values.languages ?? []).filter(known) });

// data: profileService.get(...).languages ({ languages, updatedAt }).
export function SectionLanguages({ personId, data, readOnly = false }) {
  const { register, handleSubmit, control, reset, getValues, formState: { errors, isDirty } } = useForm({
    resolver: (values, context, options) => zodResolver(saveLanguagesSchema)(onlyKnown(values), context, options),
    defaultValues: defaultsOf(data),
  });
  const save = useSectionSave({ save: (payload) => saveLanguagesAction(personId, payload), updatedAt: data.updatedAt, isDirty });
  const other = useWatch({ control, name: `languages.${OTHER_INDEX}` });

  useEffect(() => {
    if (save.version > 0) reset(defaultsOf(data));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a changed section token resets the form, never a re-render of the page
  }, [save.version]);

  const onSubmit = (values) => save.submit(values, { onSaved: () => reset(getValues()) });

  // The resolver sees the list without the unticked rows, so the row an error belongs to is found by looking through the list.
  const rowErrors = Array.isArray(errors.languages) ? errors.languages.filter(Boolean) : [];
  const nameError = rowErrors.find((row) => row.otherName)?.otherName;
  const listError = !Array.isArray(errors.languages) ? errors.languages?.root ?? errors.languages : undefined;

  const knownRows = data.languages.filter(known);
  // Pills, like the skills on the reference design: the language, with what the person can do in it.
  const view =
    knownRows.length === 0 ? (
      <p className="text-sm text-muted-foreground">No languages recorded.</p>
    ) : (
      <ul className="flex flex-wrap gap-2">
        {knownRows.map((row) => (
          <li key={row.code} className="flex items-center gap-2 rounded-full border bg-card px-3.5 py-1.5 text-sm">
            <span className="font-medium">{row.code === "OTHER" ? row.otherName || LANGUAGE_LABELS.OTHER : LANGUAGE_LABELS[row.code]}</span>
            <span className="text-xs text-muted-foreground">{ABILITIES.filter(([key]) => row[key]).map(([, label]) => label).join(" · ")}</span>
          </li>
        ))}
      </ul>
    );

  return (
    <ProfileSection
      id="languages"
      title="Languages"
      description="Tick what the person can read, write and speak."
      readOnly={readOnly}
      dirty={isDirty}
      saving={save.pending}
      savedAt={save.savedAt}
      onSubmit={handleSubmit(onSubmit)}
      onCancel={() => reset(defaultsOf(data))}
      view={view}
    >
      <div role="group" aria-label="Languages known" className="flex flex-col gap-2">
        <div className="grid grid-cols-[minmax(0,1fr)_repeat(3,4.5rem)] items-center gap-2 text-xs text-muted-foreground">
          <span>Language</span>
          {ABILITIES.map(([, label]) => (
            <span key={label} className="text-center">{label}</span>
          ))}
        </div>
        {LANGUAGE_CODES.map((code, index) => (
          <div key={code} className="grid grid-cols-[minmax(0,1fr)_repeat(3,4.5rem)] items-center gap-2 border-t pt-2">
            <span className="text-sm">{LANGUAGE_LABELS[code]}</span>
            {ABILITIES.map(([key, label]) => (
              <Controller
                key={key}
                control={control}
                name={`languages.${index}.${key}`}
                render={({ field }) => (
                  <div className="flex justify-center">
                    <Checkbox
                      aria-label={`${LANGUAGE_LABELS[code]}: ${label.toLowerCase()}`}
                      checked={Boolean(field.value)}
                      onCheckedChange={(checked) => field.onChange(checked === true)}
                      disabled={readOnly}
                    />
                  </div>
                )}
              />
            ))}
          </div>
        ))}
      </div>
      {known(other) && (
        <Field className="gap-1 sm:max-w-sm" data-invalid={Boolean(nameError)}>
          <FieldLabel htmlFor="languages-otherName" className="text-xs">Name of the other language</FieldLabel>
          <Input id="languages-otherName" {...register(`languages.${OTHER_INDEX}.otherName`)} disabled={readOnly} aria-invalid={Boolean(nameError)} />
          <FieldDescription className="text-xs">Needed when any box of “Other” is ticked.</FieldDescription>
          <FieldError className="text-xs" errors={[nameError]} />
        </Field>
      )}
      {listError && <FieldError className="text-xs" errors={[listError]} />}
      <SectionNotice conflict={save.conflict} error={save.error} onReload={save.reload} />
    </ProfileSection>
  );
}
