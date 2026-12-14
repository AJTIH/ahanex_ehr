"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Ban, CircleCheck, Eye, FileCheck2, Pencil, Printer } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyDeleted, notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { cancelPurchaseOrderAction, closePurchaseOrderAction, issuePurchaseOrderAction } from "../actions/purchase-actions";
import { canTransition } from "../rules/purchase-rules";

// The buttons at the end of a purchase order row. Each shows only when the order's status allows it (canTransition, the same rule the server
// uses) and the user holds the right; the server checks both again.
//   po: { id, poNo, status, totalAmount }   rights: { canEdit, canIssue, canCancel, canClose, canPrint }
export function PoRowActions({ po, rights }) {
  return (
    <div className="flex justify-end gap-1">
      <Button asChild variant="ghost" size="icon-sm">
        <Link href={`/purchase/orders/${po.id}`} aria-label={`View ${po.poNo}`} title="View">
          <Eye />
        </Link>
      </Button>
      {rights.canEdit && canTransition(po.status, "edit") && (
        <Button asChild variant="ghost" size="icon-sm">
          <Link href={`/purchase/orders/${po.id}?edit=1`} aria-label={`Edit ${po.poNo}`} title="Edit the draft">
            <Pencil />
          </Link>
        </Button>
      )}
      {rights.canIssue && canTransition(po.status, "issue") && <IssueOrder po={po} />}
      {rights.canCancel && canTransition(po.status, "cancel") && <ReasonAction po={po} kind="cancel" />}
      {rights.canClose && canTransition(po.status, "close") && <ReasonAction po={po} kind="close" />}
      {rights.canPrint && (
        <Button asChild variant="ghost" size="icon-sm">
          <Link href={`/purchase/orders/${po.id}/print`} aria-label={`Print ${po.poNo}`} title="Print">
            <Printer />
          </Link>
        </Button>
      )}
    </div>
  );
}

function IssueOrder({ po }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  function issue() {
    startTransition(async () => {
      try {
        await unwrapAction(issuePurchaseOrderAction(po.id));
        notifyDeleted({ entity: "purchase order", name: po.poNo, verb: "issued" });
        router.refresh();
      } catch (error) {
        notifyError("Couldn't issue the purchase order", error?.message);
      }
    });
  }

  return (
    <>
      <SavingOverlay show={pending} />
      <Button type="button" variant="ghost" size="icon-sm" onClick={() => setOpen(true)} aria-label={`Issue ${po.poNo}`} title="Issue">
        <FileCheck2 />
      </Button>
      <AlertDialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Issue {po.poNo}?</AlertDialogTitle>
            <AlertDialogDescription>An issued order can no longer be edited. It can be cancelled until goods are received.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel type="button" disabled={pending}>Not yet</AlertDialogCancel>
            <AlertDialogAction type="button" disabled={pending || !online} onClick={issue}>
              Issue
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

const REASON = {
  cancel: {
    icon: Ban,
    title: "Cancel",
    label: "Cancel purchase order",
    description: "The order stays on the record as cancelled. This cannot be undone.",
    keep: "Keep the order",
    action: cancelPurchaseOrderAction,
    done: "cancelled",
    destructive: true,
  },
  close: {
    icon: CircleCheck,
    title: "Close",
    label: "Close purchase order",
    description: "The rest of the goods will not come. The order is closed and nothing more can be received against it.",
    keep: "Keep it open",
    action: closePurchaseOrderAction,
    done: "closed",
    destructive: false,
  },
};

// Cancel or close an order: a reason is asked for (at least 3 characters).
function ReasonAction({ po, kind }) {
  const cfg = REASON[kind];
  const router = useRouter();
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();
  const tooShort = reason.trim().length < 3;
  const Icon = cfg.icon;

  function submit(event) {
    event.preventDefault();
    if (tooShort) return setError("Give a reason.");
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(cfg.action(po.id, { reason: reason.trim() }));
        setOpen(false);
        setReason("");
        notifyDeleted({ entity: "purchase order", name: po.poNo, verb: cfg.done });
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError(`Couldn't ${kind} the purchase order`, message);
      }
    });
  }

  return (
    <>
      <SavingOverlay show={pending} />
      <Button type="button" variant="ghost" size="icon-sm" className={cfg.destructive ? "text-destructive hover:text-destructive" : undefined} onClick={() => setOpen(true)} aria-label={`${cfg.title} ${po.poNo}`} title={`${cfg.title} (with a reason)`}>
        <Icon />
      </Button>
      <AlertDialog
        open={open}
        onOpenChange={(next) => {
          if (pending) return;
          setOpen(next);
          if (!next) {
            setReason("");
            setError(null);
          }
        }}
      >
        <AlertDialogContent>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <AlertDialogHeader>
              <AlertDialogTitle>
                {cfg.title} {po.poNo}?
              </AlertDialogTitle>
              <AlertDialogDescription>{cfg.description}</AlertDialogDescription>
            </AlertDialogHeader>
            <Field className="gap-1" data-invalid={Boolean(error)}>
              <FieldLabel htmlFor={`po-${kind}-reason-${po.id}`} className="text-xs">Reason</FieldLabel>
              <Textarea id={`po-${kind}-reason-${po.id}`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={250} rows={3} aria-invalid={Boolean(error) && tooShort} />
            </Field>
            {error && <FieldError className="text-xs">{error}</FieldError>}
            {!online && <p role="status" className="text-xs text-muted-foreground">You&apos;re offline — this action requires a connection.</p>}
            <AlertDialogFooter>
              <AlertDialogCancel type="button" disabled={pending}>{cfg.keep}</AlertDialogCancel>
              <Button type="submit" variant={cfg.destructive ? "destructive" : "default"} disabled={pending || !online}>
                {pending ? "Saving..." : cfg.label}
              </Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
