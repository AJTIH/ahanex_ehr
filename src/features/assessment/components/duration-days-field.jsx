"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { LABEL } from "./assessment-fields";

const MAX_DAYS = 999;

// "3 days" / "1 day" -> 3 / 1; anything else (or blank) -> null.
export function daysFromText(text) {
  const m = /^\s*(\d{1,3})\s*days?\s*$/i.exec(String(text ?? ""));
  return m ? Number(m[1]) : null;
}
export const daysToText = (n) => (n === null || n === undefined ? "" : `${n} ${n === 1 ? "day" : "days"}`);

// The duration of a complaint in days, with a left arrow (one day less) and a right arrow (one day more) around the number. The number can also
// be typed. The saved text is "3 days".
export function DurationDaysField({ id, value, onChange, label = "Duration" }) {
  const days = daysFromText(value);
  const set = (n) => onChange(daysToText(n === null ? null : Math.min(Math.max(n, 0), MAX_DAYS)));

  return (
    <Field className="gap-1">
      <FieldLabel htmlFor={id} className={LABEL}>{label}</FieldLabel>
      <div className="flex items-center gap-1">
        <Button type="button" variant="outline" size="icon" aria-label="One day less" disabled={days === null || days <= 0} onClick={() => set((days ?? 0) - 1)}>
          <ChevronLeft />
        </Button>
        <div className="relative w-28">
          <Input
            id={id}
            inputMode="numeric"
            autoComplete="off"
            className="pr-12 text-center tabular-nums"
            value={days === null ? "" : String(days)}
            placeholder="0"
            onChange={(e) => {
              const digits = e.target.value.replace(/\D/g, "").slice(0, 3);
              set(digits === "" ? null : Number(digits));
            }}
          />
          <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-sm text-muted-foreground">{days === 1 ? "day" : "days"}</span>
        </div>
        <Button type="button" variant="outline" size="icon" aria-label="One day more" disabled={days !== null && days >= MAX_DAYS} onClick={() => set((days ?? 0) + 1)}>
          <ChevronRight />
        </Button>
      </div>
    </Field>
  );
}
