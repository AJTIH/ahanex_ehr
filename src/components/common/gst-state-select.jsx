"use client";

import { GST_STATES } from "@/constants/gst-states";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

// Pick a state by name; the value is its two-digit GST code ("" = not set). Used by the clinic and the supplier forms.
export function GstStateSelect({ id = "stateCode", value, onValueChange, disabled = false, invalid = false }) {
  return (
    <Select value={value || undefined} onValueChange={onValueChange} disabled={disabled}>
      <SelectTrigger id={id} className="w-full" aria-invalid={invalid}>
        <SelectValue placeholder="Choose the state" />
      </SelectTrigger>
      <SelectContent>
        {GST_STATES.map((s) => (
          <SelectItem key={s.code} value={s.code}>{s.name}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
