"use client";

import { Controller } from "react-hook-form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";

export const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";

// Thin wrappers so every Task form builds its fields the same way (shadcn Field + control, one error line).

export function TextField({ register, errors, name, label, required = false, description, className, ...inputProps }) {
  return (
    <Field className={`gap-1 ${className ?? ""}`} data-invalid={Boolean(errors[name])}>
      <FieldLabel htmlFor={name} className={`text-xs ${required ? REQUIRED : ""}`}>
        {label}
      </FieldLabel>
      <Input id={name} {...register(name)} aria-invalid={Boolean(errors[name])} {...inputProps} />
      {description && <FieldDescription className="text-xs">{description}</FieldDescription>}
      <FieldError className="text-xs" errors={[errors[name]]} />
    </Field>
  );
}

export function TextAreaField({ register, errors, name, label, description, className, ...props }) {
  return (
    <Field className={`gap-1 ${className ?? ""}`} data-invalid={Boolean(errors[name])}>
      <FieldLabel htmlFor={name} className="text-xs">
        {label}
      </FieldLabel>
      <Textarea id={name} {...register(name)} aria-invalid={Boolean(errors[name])} {...props} />
      {description && <FieldDescription className="text-xs">{description}</FieldDescription>}
      <FieldError className="text-xs" errors={[errors[name]]} />
    </Field>
  );
}

// options: [{ value, label }]. `empty` adds a leading "no choice" row with this label (value "").
export function SelectField({ control, errors, name, label, placeholder, options, required = false, description, className }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <Field className={`gap-1 ${className ?? ""}`} data-invalid={Boolean(errors[name])}>
          <FieldLabel htmlFor={name} className={`text-xs ${required ? REQUIRED : ""}`}>
            {label}
          </FieldLabel>
          <Select value={field.value} onValueChange={field.onChange}>
            <SelectTrigger id={name} className="w-full" aria-invalid={Boolean(errors[name])}>
              <SelectValue placeholder={placeholder} />
            </SelectTrigger>
            <SelectContent>
              {options.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {description && <FieldDescription className="text-xs">{description}</FieldDescription>}
          <FieldError className="text-xs" errors={[errors[name]]} />
        </Field>
      )}
    />
  );
}
