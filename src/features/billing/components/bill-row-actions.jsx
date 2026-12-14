"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { HandCoins, PackageMinus, Pencil, Trash2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { normalizeAmount } from "@/features/consultation-fee/rules/fee-rules";
import { PAYMENT_MODES } from "@/features/visit/constants/visit-constants";
import { billOps } from "./bill-ops";
import { isFullyReturned, toPaise } from "../rules/bill-rules";
import { BillPaymentDialog } from "./bill-payment-dialog";

const LATER = "LATER";

// The buttons at the end of a bill row. Each shows only when the bill is in the right state and the user holds the right (the server checks again).
//   bill: a row of billService.listToday (or of the pharmacy sale list: ops.numberOf names its number; bill.hasReturns closes Edit and Cancel)
//   rights: { canPay, canCancel, canRefund, canReturn }
//   ops: the Server Actions and the wording of the screen (billOps by default; the pharmacy passes its own, with returnHref for "Return items")
export function BillRowActions({ bill, rights, ops = billOps, onChanged, onEdit }) {
  const standing = bill.status === "ACTIVE";
  const returned = Boolean(bill.hasReturns); // a pharmacy sale with a credit note: cancel and edit are closed (return the rest instead)
  return (
    <div className="flex justify-end gap-1">
      {onEdit && standing && rights.canCancel && toPaise(bill.paidAmount) === 0 && (
        <Button type="button" variant="ghost" size="icon-sm" onClick={() => onEdit(bill)} disabled={returned} aria-label={`Edit ${ops.noun} ${ops.numberOf(bill)}`} title={returned ? "This sale has returns. Return the rest instead." : "Edit (cancels this bill and makes a new one)"}>
          <Pencil />
        </Button>
      )}
      {!onEdit && ops.hrefOf && (
        <Button asChild variant="ghost" size="icon-sm">
          <Link href={ops.hrefOf(bill)} aria-label={`Open ${ops.noun} ${ops.numberOf(bill)}`} title="Open">
            <Pencil />
          </Link>
        </Button>
      )}
      {standing && rights.canPay && toPaise(bill.balance) > 0 && <PayBalance bill={bill} ops={ops} onChanged={onChanged} />}
      {standing && ops.returnHref && rights.canReturn && !isFullyReturned(bill) && (
        <Button asChild variant="ghost" size="sm">
          <Link href={ops.returnHref(bill)} aria-label={`Return items of ${ops.noun} ${ops.numberOf(bill)}`}>
            <PackageMinus /> Return items
          </Link>
        </Button>
      )}
      {standing && rights.canCancel && (returned ? (
        <Button type="button" variant="ghost" size="icon-sm" disabled aria-label={`Cancel ${ops.noun} ${ops.numberOf(bill)}`} title="This sale has returns. Return the rest instead.">
          <Trash2 />
        </Button>
      ) : (
        <CancelBill bill={bill} canRefund={rights.canRefund} ops={ops} onChanged={onChanged} />
      ))}
      {(!standing || returned) && rights.canRefund && toPaise(bill.refundDue) > 0 && <RefundBill bill={bill} ops={ops} onChanged={onChanged} />}
    </div>
  );
}

export function PayBalance({ bill, ops, onChanged, label = "Pay" }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)} aria-label={`Take payment for ${ops.noun} ${ops.numberOf(bill)}`}>
        <HandCoins /> {label}
      </Button>
      <BillPaymentDialog
        open={open}
        onOpenChange={setOpen}
        title={`Payment for ${ops.numberOf(bill)}`}
        description={`${bill.partyName} · total ${formatRupees(bill.totalAmount)} · balance ${formatRupees(bill.balance)}. The payments cannot be more than the balance.`}
        total={bill.balance}
        onSubmit={async (payments) => {
          const result = await unwrapAction(ops.addPayments(bill.id, { payments }));
          notifySaved({ entity: "payment", name: `${ops.numberOf(bill)} · ${result.payments.map((p) => p.receiptNo).join(", ")}`, isEdit: false });
          router.refresh();
          onChanged?.();
        }}
      />
    </>
  );
}

// Cancel a bill. It gets a credit note for its whole value. Money already received goes back now (needs the refund right) or stays due.
function CancelBill({ bill, canRefund, ops, onChanged }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [mode, setMode] = useState(canRefund ? "CASH" : LATER);
  const [reference, setReference] = useState("");
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();
  const paid = toPaise(bill.paidAmount) > 0;
  const returnNow = paid && mode !== LATER;

  function submit(event) {
    event.preventDefault();
    if (reason.trim().length < 3) return setError("Give a reason for the cancellation.");
    if (returnNow && PAYMENT_MODES[mode].needsReference && !reference.trim()) return setError("Enter the transaction or approval number.");
    setError(null);
    startTransition(async () => {
      try {
        const result = await unwrapAction(ops.cancel(bill.id, { reason: reason.trim(), refund: returnNow ? { mode, reference: reference.trim() || null } : null }));
        setOpen(false);
        toast.success(`${ops.noun[0].toUpperCase()}${ops.noun.slice(1)} cancelled`, {
          description: `${ops.numberOf(bill)} is cancelled. Credit note ${result.creditNoteNo}.${result.refund ? ` ${formatRupees(result.refund.amount)} returned.` : paid ? ` ${formatRupees(result.refundDue)} still to be returned.` : ""}`,
        });
        router.refresh();
          onChanged?.();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError(`Couldn't cancel the ${ops.noun}`, message);
      }
    });
  }

  return (
    <>
      <Button type="button" variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" onClick={() => setOpen(true)} aria-label={`Cancel ${ops.noun} ${ops.numberOf(bill)}`} title="Delete (cancel with a reason)">
        <Trash2 />
      </Button>
      <AlertDialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
        <AlertDialogContent>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <AlertDialogHeader>
              <AlertDialogTitle>Cancel {ops.noun} {ops.numberOf(bill)}?</AlertDialogTitle>
              <AlertDialogDescription>
                The {ops.noun} stays on the record as cancelled and gets a credit note for its full value of {formatRupees(bill.totalAmount)}. This cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>

            <Field className="gap-1" data-invalid={Boolean(error) && reason.trim().length < 3}>
              <FieldLabel htmlFor="bill-cancel-reason" className="text-xs">Reason</FieldLabel>
              <Textarea id="bill-cancel-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={250} rows={3} />
            </Field>

            {paid && (
              <div className="flex flex-col gap-3 rounded-md border bg-muted/30 p-3">
                <p className="text-sm">
                  <span className="font-medium">{formatRupees(bill.paidAmount)}</span> was received for this {ops.noun}.
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field className="gap-1">
                    <FieldLabel htmlFor="bill-refund-mode" className="text-xs">Money goes back</FieldLabel>
                    <Select value={mode} onValueChange={setMode}>
                      <SelectTrigger id="bill-refund-mode" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {canRefund &&
                          Object.values(PAYMENT_MODES).map((m) => (
                            <SelectItem key={m.value} value={m.value}>
                              Now, by {m.label.toLowerCase()}
                            </SelectItem>
                          ))}
                        <SelectItem value={LATER}>Later (stays due)</SelectItem>
                      </SelectContent>
                    </Select>
                    {!canRefund && <FieldDescription className="text-xs">Giving money back needs the refund right. The amount stays due until someone with that right returns it.</FieldDescription>}
                  </Field>
                  {returnNow && PAYMENT_MODES[mode].needsReference && (
                    <Field className="gap-1">
                      <FieldLabel htmlFor="bill-refund-ref" className="text-xs">{PAYMENT_MODES[mode].referenceLabel}</FieldLabel>
                      <Input id="bill-refund-ref" value={reference} maxLength={40} autoComplete="off" onChange={(e) => setReference(e.target.value)} />
                    </Field>
                  )}
                </div>
              </div>
            )}

            {error && <FieldError className="text-xs">{error}</FieldError>}
            <AlertDialogFooter>
              <AlertDialogCancel type="button" disabled={pending}>Keep the {ops.noun}</AlertDialogCancel>
              <Button type="submit" variant="destructive" disabled={pending}>
                {pending ? "Cancelling..." : `Cancel ${ops.noun}`}
              </Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

// Money given back for a cancelled bill that still has an amount due.
export function RefundBill({ bill, ops, onChanged, label }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState("CASH");
  const [amount, setAmount] = useState(bill.refundDue);
  const [reference, setReference] = useState("");
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  function submit(event) {
    event.preventDefault();
    const normalized = normalizeAmount(amount);
    if (normalized === null || toPaise(normalized) <= 0) return setError("Enter the amount returned.");
    if (toPaise(normalized) > toPaise(bill.refundDue)) return setError(`Only ${formatRupees(bill.refundDue)} is left to return.`);
    if (PAYMENT_MODES[mode].needsReference && !reference.trim()) return setError("Enter the transaction or approval number.");
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(ops.refund(bill.id, { mode, amount: normalized, reference: reference.trim() || null }));
        setOpen(false);
        notifySaved({ entity: "refund", name: `${ops.numberOf(bill)} · ${formatRupees(normalized)}`, isEdit: false });
        router.refresh();
          onChanged?.();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't record the refund", message);
      }
    });
  }

  return (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)} aria-label={`Refund for ${ops.noun} ${ops.numberOf(bill)}`}>
        <Undo2 /> {label ?? "Refund"}
      </Button>
      <AlertDialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
        <AlertDialogContent>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <AlertDialogHeader>
              <AlertDialogTitle>Refund for {ops.numberOf(bill)}</AlertDialogTitle>
              <AlertDialogDescription>
                {bill.creditNoteNo ? `Credit note ${bill.creditNoteNo}. ` : "The returns of this sale are credited. "}{formatRupees(bill.refundDue)} is still to be returned to the patient.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field className="gap-1">
                <FieldLabel htmlFor="refund-later-mode" className="text-xs">Returned by</FieldLabel>
                <Select value={mode} onValueChange={setMode}>
                  <SelectTrigger id="refund-later-mode" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.values(PAYMENT_MODES).map((m) => (
                      <SelectItem key={m.value} value={m.value}>
                        {m.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="refund-later-amount" className="text-xs">Amount (₹)</FieldLabel>
                <Input id="refund-later-amount" inputMode="decimal" value={amount} autoComplete="off" onChange={(e) => setAmount(e.target.value)} />
              </Field>
              {PAYMENT_MODES[mode].needsReference && (
                <Field className="gap-1 sm:col-span-2">
                  <FieldLabel htmlFor="refund-later-ref" className="text-xs">{PAYMENT_MODES[mode].referenceLabel}</FieldLabel>
                  <Input id="refund-later-ref" value={reference} maxLength={40} autoComplete="off" onChange={(e) => setReference(e.target.value)} />
                </Field>
              )}
            </div>
            {error && <FieldError className="text-xs">{error}</FieldError>}
            <AlertDialogFooter>
              <AlertDialogCancel type="button" disabled={pending}>Close</AlertDialogCancel>
              <Button type="submit" disabled={pending}>
                {pending ? "Saving..." : "Record refund"}
              </Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
