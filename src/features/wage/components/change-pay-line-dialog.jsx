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
import { addDays, campusToday } from "@/features/employee/rules/termRules";
import { toCents } from "@/features/wage/rules/payLineRules";
import { changePayLineAction } from "../actions/wage-actions";
import { formatRupees } from "./format-rupees";

// "Change": a new amount from a later day. The old line ends the day before and a new one starts; nothing is edited in place.
export function ChangePayLineDialog({ line }) {
  const online = useOnlineStatus();
  const earliest = addDays(line.effectiveFrom, 1);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(earliest > campusToday() ? earliest : campusToday());
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  function submit(event) {
    event.preventDefault();
    setError(null);
    if (toCents(amount) === null) return setError("Enter a monthly amount greater than 0, with up to 2 decimals.");
    if (!effectiveFrom) return setError("Enter the day the new amount starts.");
    startTransition(async () => {
      try {
        await unwrapAction(changePayLineAction(line.id, { amount: amount.trim(), effectiveFrom }));
        toast.success(`The amount of ${line.headName} is changed.`);
        setOpen(false);
        setAmount("");
      } catch (caught) {
        const message = caught?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't change the pay line", message);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" aria-label={`Change ${line.headName}`}>Change</Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Change {line.headName}</DialogTitle>
            <DialogDescription>Now {formatRupees(line.amount)} per month, since {line.effectiveFrom}. The old line is kept in the history.</DialogDescription>
          </DialogHeader>
          <Field className="gap-1">
            <FieldLabel htmlFor="change-amount" className="text-xs">New amount (₹ per month)</FieldLabel>
            <Input id="change-amount" inputMode="decimal" autoComplete="off" placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} />
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="change-from" className="text-xs">Takes effect on</FieldLabel>
            <Input id="change-from" type="date" min={earliest} value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} />
            <FieldDescription className="text-xs">Must be after {line.effectiveFrom}.</FieldDescription>
          </Field>
          {!online && <p className="text-xs text-muted-foreground">You are offline. Changing a pay line needs a connection.</p>}
          {error && <FieldError className="text-xs" errors={[{ message: error }]} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={pending || !online}>{pending ? "Saving..." : "Change amount"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
