"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { notifyError } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";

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

// A reason (at least 3 characters) for a cancellation or a discount; `extra` holds the other fields of the dialog.
export function ReasonDialog({ title, description, submitLabel, destructive = false, extra = null, onSubmit, onClose }) {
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
      {extra}
      <Field className="gap-1">
        <FieldLabel htmlFor="svcReason" className="text-xs">Reason</FieldLabel>
        <Textarea id="svcReason" rows={2} maxLength={250} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Shell>
  );
}
