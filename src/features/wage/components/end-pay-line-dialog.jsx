"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { campusToday } from "@/features/employee/rules/termRules";
import { endPayLineAction } from "../actions/wage-actions";

// "End": the line stops on a day the user chooses (not before it started). The same head can be added again from a later day.
export function EndPayLineDialog({ line }) {
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [effectiveTo, setEffectiveTo] = useState(campusToday() < line.effectiveFrom ? line.effectiveFrom : campusToday());
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  function submit(event) {
    event.preventDefault();
    setError(null);
    if (!effectiveTo) return setError("Enter the day it ends.");
    startTransition(async () => {
      try {
        await unwrapAction(endPayLineAction(line.id, { effectiveTo }));
        toast.success(`${line.headName} ends on ${effectiveTo}.`);
        setOpen(false);
      } catch (caught) {
        const message = caught?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't end the pay line", message);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" aria-label={`End ${line.headName}`}>End</Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>End {line.headName}</DialogTitle>
            <DialogDescription>The line stays in the history. Add the head again later if it starts again.</DialogDescription>
          </DialogHeader>
          <Field className="gap-1">
            <FieldLabel htmlFor="end-to" className="text-xs">Ends on</FieldLabel>
            <Input id="end-to" type="date" min={line.effectiveFrom} value={effectiveTo} onChange={(event) => setEffectiveTo(event.target.value)} />
            <FieldDescription className="text-xs">The last day it counts. It started on {line.effectiveFrom}.</FieldDescription>
          </Field>
          {!online && <p className="text-xs text-muted-foreground">You are offline. Ending a pay line needs a connection.</p>}
          {error && <FieldError className="text-xs" errors={[{ message: error }]} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={pending || !online}>{pending ? "Saving..." : "End pay line"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
