"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarX, Plus } from "lucide-react";
import { toast } from "sonner";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { SearchableSelect } from "@/components/common/searchable-select";
import { delegationSchema } from "@/features/approval/validation/delegation-validation";
import { createDelegationAction, endDelegationAction } from "@/features/approval/actions/delegation-actions";

const STATE = {
  IN_FORCE: { label: "In force", className: "border-transparent bg-chart-2/15 text-chart-2" },
  LATER: { label: "Starts later", className: "border-transparent bg-primary/15 text-primary" },
  FINISHED: { label: "Finished", className: "border-transparent bg-muted text-muted-foreground" },
  ENDED: { label: "Ended early", className: "border-transparent bg-muted text-muted-foreground" },
};

function AddDelegationDialog({ people, today, canChooseDelegator }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [delegatorUserId, setDelegator] = useState("");
  const [delegateUserId, setDelegate] = useState("");
  const [fromDate, setFrom] = useState(today);
  const [toDate, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const options = people.map((p) => ({ value: String(p.id), label: p.name }));

  function submit(event) {
    event.preventDefault();
    const data = { delegatorUserId: canChooseDelegator ? delegatorUserId : "", delegateUserId, fromDate, toDate, reason };
    const parsed = delegationSchema.safeParse(data);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path[0], i.message])));
      return;
    }
    setErrors({});
    setError(null);
    startTransition(async () => {
      try {
        const result = await unwrapAction(createDelegationAction(parsed.data));
        toast.success(result.reached > 0 ? `Hand-over saved. ${result.reached} waiting approval(s) now reach them too.` : "Hand-over saved");
        setOpen(false);
        router.refresh();
      } catch (failure) {
        const message = failure?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't save the hand-over", message);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button">
          <Plus />
          <span className="max-sm:sr-only">Hand over approvals</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <SavingOverlay show={pending} />
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>Hand over approvals</DialogTitle>
            <DialogDescription>While you are away, the person you choose sees and decides the approvals that come to you. You can still decide them yourself; whoever acts first settles it.</DialogDescription>
          </DialogHeader>
          {canChooseDelegator && (
            <Field className="gap-1" data-invalid={Boolean(errors.delegatorUserId)}>
              <FieldLabel htmlFor="dg-delegator" className="text-xs">Whose approvals (leave empty for your own)</FieldLabel>
              <SearchableSelect id="dg-delegator" value={delegatorUserId || "none"} onValueChange={(v) => setDelegator(v === "none" ? "" : v)} noneLabel="My own" options={options} placeholder="My own" />
            </Field>
          )}
          <Field className="gap-1" data-invalid={Boolean(errors.delegateUserId)}>
            <FieldLabel htmlFor="dg-delegate" className="text-xs">Who takes over</FieldLabel>
            <SearchableSelect id="dg-delegate" value={delegateUserId} onValueChange={setDelegate} options={options} placeholder="Choose a person" aria-invalid={Boolean(errors.delegateUserId)} />
            <FieldError className="text-xs" errors={errors.delegateUserId ? [{ message: errors.delegateUserId }] : []} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field className="gap-1" data-invalid={Boolean(errors.fromDate)}>
              <FieldLabel htmlFor="dg-from" className="text-xs">First day</FieldLabel>
              <Input id="dg-from" type="date" value={fromDate} onChange={(e) => setFrom(e.target.value)} aria-invalid={Boolean(errors.fromDate)} />
              <FieldError className="text-xs" errors={errors.fromDate ? [{ message: errors.fromDate }] : []} />
            </Field>
            <Field className="gap-1" data-invalid={Boolean(errors.toDate)}>
              <FieldLabel htmlFor="dg-to" className="text-xs">Last day</FieldLabel>
              <Input id="dg-to" type="date" value={toDate} min={fromDate} onChange={(e) => setTo(e.target.value)} aria-invalid={Boolean(errors.toDate)} />
              <FieldError className="text-xs" errors={errors.toDate ? [{ message: errors.toDate }] : []} />
            </Field>
          </div>
          <Field className="gap-1">
            <FieldLabel htmlFor="dg-reason" className="text-xs">Reason (optional)</FieldLabel>
            <Textarea id="dg-reason" rows={2} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
            <FieldDescription className="text-xs">For example “On leave”.</FieldDescription>
          </Field>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={pending || !online}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EndButton({ id, label }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={pending}
      aria-label={`End the hand-over to ${label}`}
      onClick={() =>
        startTransition(async () => {
          try {
            await unwrapAction(endDelegationAction(id));
            toast.success("Hand-over ended");
            router.refresh();
          } catch (failure) {
            notifyError("Couldn't end the hand-over", failure?.message ?? "Try again.");
          }
        })
      }
    >
      <CalendarX />
      End
    </Button>
  );
}

// Hand-overs of approvals: the page's list (delegationService.list) with the form to add one.
export function DelegationsBoard({ result, people, today }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <AddDelegationDialog people={people} today={today} canChooseDelegator={result.canChooseDelegator} />
      </div>
      {result.items.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">No hand-overs yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>From</TableHead>
              <TableHead>To</TableHead>
              <TableHead>Period</TableHead>
              <TableHead>State</TableHead>
              <TableHead className="text-right"><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.map((d) => (
              <TableRow key={d.id}>
                <TableCell className="text-sm">{d.delegatorName}</TableCell>
                <TableCell className="text-sm">
                  {d.delegateName}
                  {d.reason && <span className="block text-xs text-muted-foreground">{d.reason}</span>}
                </TableCell>
                <TableCell className="text-sm tabular-nums">{d.fromDate} to {d.toDate}</TableCell>
                <TableCell><Badge variant="outline" className={STATE[d.state].className}>{STATE[d.state].label}</Badge></TableCell>
                <TableCell className="text-right">{d.mine && (d.state === "IN_FORCE" || d.state === "LATER") && <EndButton id={d.id} label={d.delegateName} />}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
