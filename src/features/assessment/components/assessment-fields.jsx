"use client";

import { Controller } from "react-hook-form";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export const LABEL = "text-xs";
const NONE = "none"; // a Select item cannot have an empty value: "none" stands for "not chosen"

// A text box registered with React Hook Form.
export function TextField({ register, errors, name, label, className = "", ...props }) {
  const error = name.split(".").reduce((node, key) => node?.[key], errors);
  return (
    <Field className={`gap-1 dark:data-[invalid=true]:text-stone-100 ${className}`} data-invalid={Boolean(error)}>
      <FieldLabel htmlFor={name} className={LABEL}>{label}</FieldLabel>
      <Input id={name} {...register(name)} autoComplete="off" aria-invalid={Boolean(error)} {...props} />
      <FieldError className="text-xs dark:text-stone-100" errors={[error]} />
    </Field>
  );
}

export function AreaField({ register, errors, name, label, rows = 2, className = "", ...props }) {
  const error = name.split(".").reduce((node, key) => node?.[key], errors);
  return (
    <Field className={`gap-1 dark:data-[invalid=true]:text-stone-100 ${className}`} data-invalid={Boolean(error)}>
      <FieldLabel htmlFor={name} className={LABEL}>{label}</FieldLabel>
      <Textarea id={name} rows={rows} {...register(name)} aria-invalid={Boolean(error)} {...props} />
      <FieldError className="text-xs dark:text-stone-100" errors={[error]} />
    </Field>
  );
}

// A choice from a short list. `allowNone` adds a "Not recorded" row that clears the choice.
export function ChoiceField({ control, name, label, options, allowNone = true, className = "" }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <Field className={`gap-1 ${className}`}>
          <FieldLabel htmlFor={name} className={LABEL}>{label}</FieldLabel>
          <Select value={field.value ? field.value : NONE} onValueChange={(v) => field.onChange(v === NONE ? "" : v)}>
            <SelectTrigger id={name} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {allowNone && <SelectItem value={NONE}>Not recorded</SelectItem>}
              {options.map((o) => (
                <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
    />
  );
}

// A row of tick boxes: [[field, label], ...].
export function CheckGroup({ control, items, legend, onToggle }) {
  return (
    <fieldset className="flex flex-col gap-2">
      {legend && <legend className={`${LABEL} mb-1 font-medium`}>{legend}</legend>}
      <div className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
        {items.map(([name, label]) => (
          <Controller
            key={name}
            control={control}
            name={name}
            render={({ field }) => (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={Boolean(field.value)} onCheckedChange={(v) => { field.onChange(v === true); onToggle?.(); }} />
                {label}
              </label>
            )}
          />
        ))}
      </div>
    </fieldset>
  );
}

// The colour of each choice: text only, no card behind it; the chosen choice is bold (see chipClass).
const TONES = {
  ok: { rest: "text-chart-2 dark:text-stone-100", chosen: "text-chart-2 dark:text-stone-100" },
  warn: { rest: "text-chart-3 dark:text-stone-100", chosen: "text-chart-3 dark:text-stone-100" },
  danger: { rest: "text-destructive dark:text-stone-100", chosen: "text-destructive dark:text-stone-100" },
  neutral: { rest: "text-muted-foreground dark:text-stone-100", chosen: "text-foreground dark:text-stone-100" },
};
const ANSWER_TONE = { UNKNOWN: "neutral", YES: "danger", NO: "ok" };

// The class of one choice chip. The radio / tick box inside takes the tone's colour (`--chip`, a theme token that is lighter in dark mode)
// for its border and fill, whatever colour the label text is; the dot / tick keeps the base `text-primary-foreground`.
const CHIP_VAR = { ok: "[--chip:var(--chart-2)]", warn: "[--chip:var(--chart-3)]", danger: "[--chip:var(--destructive)]", neutral: "[--chip:var(--muted-foreground)]" };
export const chipClass = (tone, chosen) =>
  `${CHIP_VAR[tone]} flex cursor-pointer items-center gap-2 rounded-md px-3 py-1.5 text-sm transition-colors hover:brightness-95 ${chosen ? `${TONES[tone].chosen} font-semibold` : `${TONES[tone].rest} font-medium`}`;
// The focus outline (border + ring) also follows the tone, so a focused radio is not outlined in the primary blue.
export const CHIP_CONTROL = "border-[color:var(--chip)] data-checked:border-[color:var(--chip)] data-checked:bg-[color:var(--chip)] dark:bg-transparent dark:data-checked:bg-[color:var(--chip)] focus-visible:border-[color:var(--chip)] focus-visible:ring-[color:var(--chip)]/30 group-has-[:focus-visible]/field-label:data-checked:border-[color:var(--chip)]";

// Unknown / Yes / No as three coloured radio chips.
export function AnswerRadio({ control, name, label, options }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <RadioGroup value={field.value || "UNKNOWN"} onValueChange={field.onChange} aria-label={label} className="flex flex-wrap gap-2">
          {options.map((o) => (
            <label key={o.value} className={chipClass(ANSWER_TONE[o.value] ?? "neutral", (field.value || "UNKNOWN") === o.value)}>
              <RadioGroupItem value={o.value} className={CHIP_CONTROL} />
              {o.label}
            </label>
          ))}
        </RadioGroup>
      )}
    />
  );
}

// A row of radio chips for a plain value (not a form field): options are [{ value, label, tone? }], each shown in its own colour.
export function ChipRadio({ value, onChange, options, label, disabled = false, vertical = false }) {
  return (
    <RadioGroup value={value || ""} onValueChange={onChange} aria-label={label} disabled={disabled} className={vertical ? "flex flex-col gap-1.5" : "flex flex-wrap gap-2"}>
      {options.map((o) => (
        <label key={o.value} className={chipClass(o.tone ?? "neutral", value === o.value)}>
          <RadioGroupItem value={o.value} className={CHIP_CONTROL} />
          {o.label}
        </label>
      ))}
    </RadioGroup>
  );
}

// A choice from a short list as a column of coloured radio chips, for a form field. Clicking the chosen one again clears it.
export function RadioColumn({ control, name, label, options }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <div className="flex flex-col gap-1.5">
          <span className={`${LABEL} font-medium`}>{label}</span>
          <RadioGroup value={field.value || ""} onValueChange={field.onChange} aria-label={label} className="flex flex-col gap-1.5">
            {options.map((o) => (
              <label key={o.value} className={chipClass(o.tone ?? "neutral", field.value === o.value)}>
                <RadioGroupItem value={o.value} className={CHIP_CONTROL} onClick={() => field.value === o.value && field.onChange("")} />
                {o.label}
              </label>
            ))}
          </RadioGroup>
        </div>
      )}
    />
  );
}
