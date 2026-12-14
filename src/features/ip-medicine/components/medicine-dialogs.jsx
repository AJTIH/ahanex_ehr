"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { returnMedicineAction } from "../actions/ip-medicine-actions";

export function useSubmit(onDone) {
  const router = useRouter();
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();
  const submit = (task, failTitle) =>
    startTransition(async () => {
      setError(null);
      try {
        await task();
        onDone?.();
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError(failTitle, message);
      }
    });
  return { error, setError, pending, submit };
}

export function Shell({ title, description, onClose, pending, onSubmit, submitLabel, error, destructive = false, children }) {
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={onSubmit} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {children}
          {error && <FieldError className="text-xs">{error}</FieldError>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>Cancel</Button>
            <Button type="submit" variant={destructive ? "destructive" : "default"} disabled={pending}>{pending ? "Saving..." : submitLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ReasonDialog({ title, description, submitLabel, destructive, onSubmit, onClose }) {
  const [reason, setReason] = useState("");
  const { error, setError, pending, submit } = useSubmit(onClose);
  return (
    <Shell
      title={title}
      description={description}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel={submitLabel}
      destructive={destructive}
      onSubmit={(e) => {
        e.preventDefault();
        if (reason.trim().length < 3) return setError("Give a reason.");
        submit(() => onSubmit(reason.trim()), title);
      }}
    >
      <Field className="gap-1">
        <FieldLabel htmlFor="medReason" className="text-xs">Reason</FieldLabel>
        <Textarea id="medReason" rows={2} maxLength={250} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Shell>
  );
}

export function ReturnDialog({ admission, issue, onClose }) {
  const left = issue.quantity - issue.returnedQty;
  const [quantity, setQuantity] = useState(String(left));
  const [reason, setReason] = useState("");
  const { error, setError, pending, submit } = useSubmit(() => {
    notifySaved({ entity: "medicine return", name: issue.itemName, isEdit: false });
    onClose();
  });
  return (
    <Shell
      title={`Take back ${issue.itemName}`}
      description={`Batch ${issue.batchNo} · ${left} of ${issue.quantity} can come back. It goes into the same batch and the patient is charged for what was kept.`}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel="Take back"
      onSubmit={(e) => {
        e.preventDefault();
        if (reason.trim().length < 3) return setError("Give a reason.");
        submit(() => unwrapAction(returnMedicineAction(admission.id, issue.id, { quantity: quantity.trim(), reason: reason.trim() })), "Couldn't take the medicine back");
      }}
    >
      <Field className="gap-1">
        <FieldLabel htmlFor="retQty" className="text-xs">Quantity</FieldLabel>
        <Input id="retQty" inputMode="numeric" value={quantity} maxLength={6} onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ""))} />
      </Field>
      <Field className="gap-1">
        <FieldLabel htmlFor="retReason" className="text-xs">Reason</FieldLabel>
        <Textarea id="retReason" rows={2} maxLength={250} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: the order was stopped" />
      </Field>
    </Shell>
  );
}
