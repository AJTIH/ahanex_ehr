"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ban } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyDeleted, notifyError } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { cancelAdmissionAction, setAdmissionDocumentAction } from "../actions/ip-admission-actions";
import { DOCUMENT_KINDS } from "../constants/ip-admission-constants";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

// The documents checklist: tick a document when it is received. Only with the Edit right and while the admission stands.
export function DocumentsChecklist({ admissionId, documents, canEdit }) {
  const router = useRouter();
  const [busy, setBusy] = useState(null);
  const [, startTransition] = useTransition();
  const byKind = new Map(documents.map((d) => [d.kind, d]));

  function toggle(kind, received) {
    setBusy(kind);
    startTransition(async () => {
      try {
        await unwrapAction(setAdmissionDocumentAction(admissionId, { kind, received, remarks: byKind.get(kind)?.remarks ?? "" }));
        router.refresh();
      } catch (error) {
        notifyError("Couldn't update the document", error?.message);
      } finally {
        setBusy(null);
      }
    });
  }

  return (
    <ul className="flex flex-col divide-y">
      {DOCUMENT_KINDS.map((k) => {
        const d = byKind.get(k.value);
        const received = Boolean(d?.receivedAt);
        return (
          <li key={k.value} className="flex items-center gap-3 py-2 first:pt-0 last:pb-0">
            <Checkbox id={`doc-${k.value}`} checked={received} disabled={!canEdit || busy === k.value} onCheckedChange={(c) => toggle(k.value, c === true)} />
            <label htmlFor={`doc-${k.value}`} className="flex-1 text-sm">
              {k.label}
              {received && (
                <span className="block text-xs text-muted-foreground">
                  Received {when(d.receivedAt)}
                  {d.receivedByName ? ` · ${d.receivedByName}` : ""}
                </span>
              )}
            </label>
            {!received && <Badge variant="outline">Pending</Badge>}
          </li>
        );
      })}
    </ul>
  );
}

// Cancels an admission made by mistake (needs the cancel right). The admission stays on the record.
export function CancelAdmissionButton({ admission }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  function submit(event) {
    event.preventDefault();
    if (reason.trim().length < 3) return setError("Give a reason.");
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(cancelAdmissionAction(admission.id, { reason: reason.trim() }));
        notifyDeleted({ entity: "admission", name: admission.ipNo, verb: "cancelled" });
        setOpen(false);
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't cancel the admission", message);
      }
    });
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" className="text-destructive hover:text-destructive" onClick={() => setOpen(true)}>
        <Ban /> Cancel admission
      </Button>
      <Dialog open={open} onOpenChange={(o) => !pending && setOpen(o)}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={submit} className="flex flex-col gap-3">
            <DialogHeader>
              <DialogTitle>Cancel admission {admission.ipNo}?</DialogTitle>
              <DialogDescription>Use this only for an admission made by mistake. It stays on the record as cancelled, with your reason.</DialogDescription>
            </DialogHeader>
            <Field className="gap-1">
              <FieldLabel htmlFor="cancelReason" className="text-xs">Reason</FieldLabel>
              <Textarea id="cancelReason" rows={3} maxLength={250} value={reason} onChange={(e) => setReason(e.target.value)} />
              {error && <FieldError className="text-xs">{error}</FieldError>}
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>Keep it</Button>
              <Button type="submit" variant="destructive" disabled={pending}>{pending ? "Cancelling..." : "Cancel admission"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
