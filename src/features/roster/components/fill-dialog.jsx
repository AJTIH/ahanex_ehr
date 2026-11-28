"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { shiftOptionText } from "@/features/roster/constants/roster-text";
import { planFill } from "@/features/roster/rules/fill";

// "Choose a duty for all of these days": one duty code (a plain duty, a week off or a night off - every approved code of the
// department is listed) for the cells of a row, a column or the whole sheet, with an option that makes every Sunday a week off. It only
// builds UNSAVED edits for the grid (nothing is sent to the server until Save), and shows live how many days it will set.
// Render it only while it is open, so each opening starts fresh.
//   cells        the editable cells it may fill [{ employmentId, date }]; valueOf(employmentId, date) -> shiftId | null is what they hold now
//   shifts       the department's approved codes [{ id, code, name, kind }]
//   defaultReplace  whether cells that already have a duty are replaced (the sheet starts with "no")
//   onApply(changes)  receives [{ employmentId, date, shiftId }]
export function FillDialog({ open, onOpenChange, title, description, shifts, cells, valueOf, defaultReplace = true, onApply }) {
  const weekOffShifts = shifts.filter((s) => s.kind === "WEEKLY_OFF");
  const [shiftId, setShiftId] = useState("");
  const [sundayOn, setSundayOn] = useState(weekOffShifts.length > 0);
  const [weekOffId, setWeekOffId] = useState(weekOffShifts[0] ? String(weekOffShifts[0].id) : "");
  const [replace, setReplace] = useState(defaultReplace);

  const weekOff = { enabled: sundayOn && weekOffId !== "", shiftId: weekOffId ? Number(weekOffId) : null };
  const plan = shiftId ? planFill({ cells, valueOf, shiftId: Number(shiftId), weekOff, replace }) : null;
  const weekOffCode = shifts.find((s) => String(s.id) === weekOffId)?.code;

  function apply() {
    if (!plan || plan.changes.length === 0) return;
    onApply(plan.changes);
    toast.success(`${plan.changes.length} ${plan.changes.length === 1 ? "day" : "days"} set`, { description: "Press Save to keep them." });
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <Field className="gap-1">
            <FieldLabel htmlFor="fill-duty" className="text-xs">Duty plan</FieldLabel>
            <Select value={shiftId} onValueChange={setShiftId}>
              <SelectTrigger id="fill-duty" className="w-full" aria-label="Duty plan">
                <SelectValue placeholder="Choose a duty, week off or night off" />
              </SelectTrigger>
              <SelectContent>
                {shifts.map((shift) => (
                  <SelectItem key={shift.id} value={String(shift.id)}>
                    {shiftOptionText(shift)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription className="text-xs">Duty codes, week offs and night offs approved for this department.</FieldDescription>
          </Field>

          <Field orientation="horizontal" className="items-center justify-between gap-3">
            <div className="flex flex-col gap-0.5">
              <FieldLabel htmlFor="fill-sunday" className="text-sm">Sunday is a week off</FieldLabel>
              <FieldDescription className="text-xs">
                {weekOffShifts.length === 0 ? "No week-off code is approved for this department (Settings → HRM → Shifts)." : "Every Sunday gets the week-off code below instead of the duty."}
              </FieldDescription>
            </div>
            <Switch id="fill-sunday" checked={sundayOn} onCheckedChange={setSundayOn} disabled={weekOffShifts.length === 0} aria-label="Sunday is a week off" />
          </Field>

          {sundayOn && weekOffShifts.length > 0 && (
            <Field className="gap-1">
              <FieldLabel htmlFor="fill-week-off" className="text-xs">Week-off code</FieldLabel>
              <Select value={weekOffId} onValueChange={setWeekOffId}>
                <SelectTrigger id="fill-week-off" className="w-full" aria-label="Week-off code">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {weekOffShifts.map((shift) => (
                    <SelectItem key={shift.id} value={String(shift.id)}>
                      {shiftOptionText(shift)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}

          <Field orientation="horizontal" className="items-center justify-between gap-3">
            <div className="flex flex-col gap-0.5">
              <FieldLabel htmlFor="fill-replace" className="text-sm">Replace days that already have a duty</FieldLabel>
              <FieldDescription className="text-xs">Off: only the empty days are filled.</FieldDescription>
            </div>
            <Switch id="fill-replace" checked={replace} onCheckedChange={setReplace} aria-label="Replace days that already have a duty" />
          </Field>

          <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
            {!plan
              ? "Choose a duty plan to see how many days it will set."
              : plan.changes.length === 0
                ? "Nothing to change: every day already has this."
                : `Sets ${plan.changes.length} ${plan.changes.length === 1 ? "day" : "days"}${plan.weekOffDays > 0 ? `, ${plan.weekOffDays} ${plan.weekOffDays === 1 ? "Sunday" : "Sundays"} as ${weekOffCode}` : ""}.`}
            {plan && plan.skippedFilled > 0 && ` ${plan.skippedFilled} ${plan.skippedFilled === 1 ? "day that already has" : "days that already have"} a duty ${plan.skippedFilled === 1 ? "is" : "are"} left as ${plan.skippedFilled === 1 ? "it is" : "they are"}.`}
          </p>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" disabled={!plan || plan.changes.length === 0} onClick={apply}>
            Set duty
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
