"use client";

import { Controller } from "react-hook-form";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/common/searchable-select";

// The "Room amount entry" grid of a room type: one row per charge head (a procedure category) with its day rate and hourly rate.
// `fields` / `append` / `remove` come from useFieldArray; the Room rent head cannot be removed.
export function RateGrid({ control, register, errors, fields, append, remove, categories, roomRentCategoryId, readOnly }) {
  const options = categories.map((c) => ({ value: String(c.id), label: `${c.groupName} · ${c.name}` }));
  return (
    <div className="flex flex-col gap-2">
      <div className="hidden grid-cols-[minmax(0,2fr)_1fr_1fr_auto] gap-2 px-1 text-xs font-medium text-muted-foreground md:grid">
        <span>Charge head (procedure category)</span>
        <span>Day rate</span>
        <span>Hourly rate</span>
        <span className="w-8" />
      </div>
      {fields.map((field, index) => {
        const rowErrors = errors.rates?.[index];
        const isRoomRent = roomRentCategoryId !== null && Number(field.categoryId) === roomRentCategoryId;
        return (
          <div key={field.id} className="grid grid-cols-2 gap-2 rounded-md border p-2 md:grid-cols-[minmax(0,2fr)_1fr_1fr_auto] md:items-start md:border-0 md:p-0">
            <Field className="col-span-2 gap-1 md:col-span-1" data-invalid={Boolean(rowErrors?.categoryId)}>
              <FieldLabel htmlFor={`rate-head-${index}`} className="text-xs md:sr-only">Charge head</FieldLabel>
              <Controller
                control={control}
                name={`rates.${index}.categoryId`}
                render={({ field: f }) => (
                  <SearchableSelect id={`rate-head-${index}`} value={f.value ? String(f.value) : ""} onValueChange={(v) => f.onChange(v)} options={options} placeholder="Search the procedure categories" disabled={readOnly || isRoomRent} aria-invalid={Boolean(rowErrors?.categoryId)} />
                )}
              />
              <FieldError className="text-xs" errors={[rowErrors?.categoryId]} />
            </Field>
            <Field className="gap-1" data-invalid={Boolean(rowErrors?.dayRate)}>
              <FieldLabel htmlFor={`rate-day-${index}`} className="text-xs md:sr-only">Day rate</FieldLabel>
              <Input id={`rate-day-${index}`} inputMode="decimal" className="text-right tabular-nums" disabled={readOnly} {...register(`rates.${index}.dayRate`)} aria-invalid={Boolean(rowErrors?.dayRate)} />
              <FieldError className="text-xs" errors={[rowErrors?.dayRate]} />
            </Field>
            <Field className="gap-1" data-invalid={Boolean(rowErrors?.hourlyRate)}>
              <FieldLabel htmlFor={`rate-hour-${index}`} className="text-xs md:sr-only">Hourly rate</FieldLabel>
              <Input id={`rate-hour-${index}`} inputMode="decimal" className="text-right tabular-nums" disabled={readOnly} {...register(`rates.${index}.hourlyRate`)} aria-invalid={Boolean(rowErrors?.hourlyRate)} />
              <FieldError className="text-xs" errors={[rowErrors?.hourlyRate]} />
            </Field>
            <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove this charge head" disabled={readOnly || isRoomRent} onClick={() => remove(index)}>
              <Trash2 />
            </Button>
          </div>
        );
      })}
      {typeof errors.rates?.message === "string" && <p role="alert" className="text-xs text-destructive">{errors.rates.message}</p>}
      {!readOnly && (
        <div>
          <Button type="button" variant="outline" size="sm" onClick={() => append({ categoryId: "", dayRate: "0.00", hourlyRate: "0.00" })}>
            <Plus />
            Add a charge head
          </Button>
        </div>
      )}
    </div>
  );
}
