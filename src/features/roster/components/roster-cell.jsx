"use client";

import { useState } from "react";
import { cn } from "cn";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { KIND_CLASS, PLAN_OUTLINE_NEUTRAL, TONE_OUTLINE, shiftOptionText } from "@/features/roster/constants/roster-text";

const EMPTY = "__empty"; // Radix Select items cannot have an empty value
// Every planned duty cell has an outline in the colour of its day column (`tone`: weekoff = Sunday / second Saturday, holiday, or none = neutral); the fill still shows the kind and an unsaved cell adds a small primary dot in its corner (a ring would hide the outline).

// One day of one employee. At most ONE Select is mounted at a time (a 50 x 31 grid must not mount 1,550 Radix Selects): every other
// cell is a plain button showing the duty code, and a click turns just that cell into an open Select of the department's approved
// codes. `value` is { shiftId, code } or null; `shifts` the approved codes [{ id, code, name, kind }]; `onChange(shiftId | null)`.
// A cell that cannot be edited (locked month, no edit right, employee not in the department that day) is a greyed span.
// `tip` (lines of text, the first one bold) is shown in a tooltip on hover or focus: who, which day, what is planned and, for a cell
// that cannot be edited, why. It needs a TooltipProvider above it (the grid has one).
export function RosterCell({ value, shifts, disabled = false, pending = false, label, tip = null, tone = null, onChange }) {
  const [active, setActive] = useState(false);
  const code = value?.code ?? "";
  const kind = shifts.find((s) => s.id === value?.shiftId)?.kind ?? "WORK";
  const outline = `border ${TONE_OUTLINE[tone] ?? PLAN_OUTLINE_NEUTRAL}`;

  const withTip = (trigger) =>
    tip ? (
      <Tooltip>
        <TooltipTrigger asChild>{trigger}</TooltipTrigger>
        <TooltipContent>
          <div className="flex flex-col gap-0.5">
            {tip.map((line, index) => (
              <span key={index} className={index === 0 ? "font-medium" : undefined}>
                {line}
              </span>
            ))}
          </div>
        </TooltipContent>
      </Tooltip>
    ) : (
      trigger
    );

  if (disabled) {
    return withTip(
      <span aria-disabled="true" aria-label={`${label}: ${code || "empty"}, not editable`} className={cn("flex h-7 min-w-9 items-center justify-center rounded bg-muted/40 px-1 text-xs text-muted-foreground", code && outline)}>
        {code}
      </span>,
    );
  }

  if (!active) {
    return withTip(
      <button
        type="button"
        aria-label={`${label}: ${code || "empty"}`}
        data-pending={pending ? "true" : undefined}
        onClick={() => setActive(true)}
        className={cn(
          "flex h-7 min-w-9 items-center justify-center rounded px-1 text-xs font-medium outline-none transition-colors hover:ring-2 hover:ring-ring/50 focus-visible:ring-2 focus-visible:ring-ring",
          code ? `${KIND_CLASS[kind]} ${outline}` : "border border-dashed border-input text-muted-foreground",
          pending && "relative after:absolute after:-top-1 after:-right-1 after:size-2 after:rounded-full after:bg-primary after:ring-2 after:ring-background",
        )}
      >
        {code || "—"}
      </button>,
    );
  }

  return (
    <Select
      open
      value={value ? String(value.shiftId) : EMPTY}
      onOpenChange={(open) => {
        if (!open) setActive(false);
      }}
      onValueChange={(next) => {
        setActive(false);
        onChange(next === EMPTY ? null : Number(next));
      }}
    >
      <SelectTrigger size="sm" aria-label={label} className="h-7 w-full min-w-10 gap-0.5 px-1.5 text-xs">
        <SelectValue>{code || "—"}</SelectValue>
      </SelectTrigger>
      <SelectContent position="popper">
        <SelectItem value={EMPTY}>— (empty)</SelectItem>
        {shifts.map((shift) => (
          <SelectItem key={shift.id} value={String(shift.id)}>
            {shiftOptionText(shift)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
