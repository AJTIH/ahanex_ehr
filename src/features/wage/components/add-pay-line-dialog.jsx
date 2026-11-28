"use client";

import { useState, useTransition } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { campusToday } from "@/features/employee/rules/termRules";
import { toCents } from "@/features/wage/rules/payLineRules";
import { addPayLineAction } from "../actions/wage-actions";

// "Add pay line": a pay head, a monthly amount in rupees and the day it starts. `heads` are the active pay heads ({ id, name, kind }); the server checks both
// keys, the head, the term and that the head has no other line over those days.
export function AddPayLineDialog({ employeeId, heads }) {
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [payHeadId, setPayHeadId] = useState("");
  const [amount, setAmount] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(campusToday());
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  function submit(event) {
    event.preventDefault();
    setError(null);
    if (!payHeadId) return setError("Choose a pay head.");
    if (toCents(amount) === null) return setError("Enter a monthly amount greater than 0, with up to 2 decimals.");
    if (!effectiveFrom) return setError("Enter the day it starts.");
    startTransition(async () => {
      try {
        await unwrapAction(addPayLineAction(employeeId, { payHeadId: Number(payHeadId), amount: amount.trim(), effectiveFrom }));
        toast.success("Pay line added.");
        setOpen(false);
        setPayHeadId("");
        setAmount("");
      } catch (caught) {
        const message = caught?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't add the pay line", message);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm">
          <Plus />
          Add pay line
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Add pay line</DialogTitle>
            <DialogDescription>A head, how much per month and the day it starts. The amount is shown only to people with the Payroll rights.</DialogDescription>
          </DialogHeader>
          <Field className="gap-1">
            <FieldLabel htmlFor="pay-line-head" className="text-xs">Pay head</FieldLabel>
            <Select value={payHeadId || undefined} onValueChange={setPayHeadId}>
              <SelectTrigger id="pay-line-head" className="w-full">
                <SelectValue placeholder={heads.length ? "Choose a pay head" : "No active pay head"} />
              </SelectTrigger>
              <SelectContent>
                {heads.map((head) => (
                  <SelectItem key={head.id} value={String(head.id)}>{head.kind === "DEDUCTION" ? `${head.name} (deduction)` : head.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="pay-line-amount" className="text-xs">Amount (₹ per month)</FieldLabel>
            <Input id="pay-line-amount" inputMode="decimal" autoComplete="off" placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} />
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="pay-line-from" className="text-xs">Starts on</FieldLabel>
            <Input id="pay-line-from" type="date" value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} />
            <FieldDescription className="text-xs">It cannot be before this term started.</FieldDescription>
          </Field>
          {!online && <p className="text-xs text-muted-foreground">You are offline. Adding a pay line needs a connection.</p>}
          {error && <FieldError className="text-xs" errors={[{ message: error }]} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={pending || !online}>{pending ? "Saving..." : "Add pay line"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
