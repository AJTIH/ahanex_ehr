"use client";

import { Controller } from "react-hook-form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";

// A Select item cannot have an empty value, so "nothing chosen" is this word on screen and null in the form.
export const NONE = "none";

// A labelled drop-down bound to a react-hook-form field. `options` are { value, label }; ids are numbers in the form (numeric).
export function ChoiceField({ control, name, id, label, options, error, description, disabled = false, numeric = false, placeholder = "Choose", onChange }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <Field className="gap-1" data-invalid={Boolean(error)} data-disabled={disabled}>
          <FieldLabel htmlFor={id} className="text-xs">{label}</FieldLabel>
          <Select
            value={field.value === null || field.value === undefined || field.value === "" ? "" : String(field.value)}
            onValueChange={(value) => {
              const next = value === NONE ? null : numeric ? Number(value) : value;
              field.onChange(next);
              onChange?.(next);
            }}
            disabled={disabled}
          >
            <SelectTrigger id={id} className="w-full" aria-invalid={Boolean(error)}>
              <SelectValue placeholder={placeholder} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>None</SelectItem>
              {options.map((option) => (
                <SelectItem key={option.value} value={String(option.value)}>{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {description && <FieldDescription className="text-xs">{description}</FieldDescription>}
          <FieldError className="text-xs" errors={[error]} />
        </Field>
      )}
    />
  );
}

// A value saved earlier and deactivated since is still offered (the page passes only the stored ones), marked so it is clear.
export const optionsOf = (list) => list.map((row) => ({ value: row.id, label: row.inactive ? `${row.name} (inactive)` : row.name }));
export const labelOptions = (values, labels) => values.map((value) => ({ value, label: labels[value] }));
