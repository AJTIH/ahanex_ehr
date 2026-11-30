"use client";

import { Controller } from "react-hook-form";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";

// A text input in the compact master-form shape (label, input, hint, error).
export function TextField({ id, label, register, errors, hint, disabled, className, inputMode, placeholder, required = true, maxLength, type }) {
  return (
    <Field className="gap-1" data-invalid={Boolean(errors[id])}>
      <FieldLabel htmlFor={id} className={`text-xs ${required ? REQUIRED : ""}`}>{label}</FieldLabel>
      <Input
        id={id}
        type={type}
        maxLength={maxLength}
        {...register(id)}
        disabled={disabled}
        className={className}
        inputMode={inputMode}
        placeholder={placeholder}
        autoComplete="off"
        aria-invalid={Boolean(errors[id])}
      />
      {hint && <FieldDescription className="text-xs">{hint}</FieldDescription>}
      <FieldError className="text-xs" errors={[errors[id]]} />
    </Field>
  );
}

// A shadcn Select bound to a form field. `items` are { value, label }; values are strings.
// `onChange` runs after the field changes (the group field uses it to clear the category).
export function SelectField({ id, label, control, errors, items, disabled, placeholder, onChange, hint, required = true }) {
  return (
    <Controller
      control={control}
      name={id}
      render={({ field }) => (
        <Field className="gap-1" data-invalid={Boolean(errors[id])} data-disabled={disabled}>
          <FieldLabel htmlFor={id} className={`text-xs ${required ? REQUIRED : ""}`}>{label}</FieldLabel>
          <Select
            value={field.value ?? ""}
            onValueChange={(value) => {
              field.onChange(value);
              onChange?.(value);
            }}
            disabled={disabled}
          >
            <SelectTrigger id={id} className="w-full" aria-invalid={Boolean(errors[id])}>
              <SelectValue placeholder={placeholder} />
            </SelectTrigger>
            <SelectContent>
              {items.map((item) => (
                <SelectItem key={item.value} value={String(item.value)}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {hint && <FieldDescription className="text-xs">{hint}</FieldDescription>}
          <FieldError className="text-xs" errors={[errors[id]]} />
        </Field>
      )}
    />
  );
}
