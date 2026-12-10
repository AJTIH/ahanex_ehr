"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Printer } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { PAYMENT_MODES, paths as billPaths } from "@/features/ip-bill/constants/ip-bill-constants";
import { fromPaise } from "@/features/ip-bill/rules/bill-account-rules";
import { newRequestId } from "@/features/ip-service/components/service-grid";
import { saveDischargeBillAction } from "../actions/ip-discharge-bill-actions";

// Money typed in a box, in paise; anything that is not money counts as nothing.
const paise = (text) => (/^\d{1,8}(\.\d{1,2})?$/.test(String(text).trim()) ? Math.round(Number(text) * 100) : 0);

// Settle the stay: a discount, the held deposit, a payment, then the numbered final bill, all in one save.
//   data: ipDischargeBillService.byNumber() with state OPEN and the right to save
export function SettleForm({ data }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const { patient, account, rights } = data;
  const [requestId, setRequestId] = useState(newRequestId);
  const [discount, setDiscount] = useState("");
  const [reason, setReason] = useState("");
  const [useDeposit, setUseDeposit] = useState(false);
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState("CASH");
  const [reference, setReference] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(null);

  const balance = Math.round(Number(account.balance) * 100);
  const discountPaise = Math.min(paise(discount), Math.max(balance, 0));
  const depositPaise = useDeposit ? Math.min(Math.round(Number(account.depositHeld) * 100), Math.max(balance - discountPaise, 0)) : 0;
  const remaining = balance - discountPaise - depositPaise - paise(amount);
  const needsReference = PAYMENT_MODES[mode]?.needsReference;

  function submit() {
    setError("");
    startTransition(async () => {
      try {
        const result = await unwrapAction(
          saveDischargeBillAction(patient.admissionId, {
            requestId,
            expectedNet: account.charges,
            discount: discountPaise > 0 ? { amount: fromPaise(discountPaise), reason } : null,
            useDeposit: depositPaise > 0 ? fromPaise(depositPaise) : null,
            payment: paise(amount) > 0 ? { amount: fromPaise(paise(amount)), mode, reference: needsReference ? reference : "" } : null,
          }),
        );
        notifySaved({ entity: "final bill", name: result.billNo, isEdit: false });
        setSaved(result);
        setRequestId(newRequestId());
        setDiscount("");
        setReason("");
        setUseDeposit(false);
        setAmount("");
        setReference("");
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't save the final bill", message);
        router.refresh(); // a changed charge shows at once
      }
    });
  }

  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>Settle and save the final bill</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {saved && (
          <div role="status" className="flex flex-wrap items-center gap-3 rounded-md border bg-muted/40 p-3 text-sm">
            <CheckCircle2 className="size-4 text-primary" />
            <span>Final bill <span className="font-mono font-medium">{saved.billNo}</span> saved.</span>
            {rights.print && (
              <>
                <Button asChild variant="outline" size="sm">
                  <Link href={billPaths.statement(patient.admissionId, saved.billId)}><Printer /> Print bill</Link>
                </Button>
                {saved.receiptEntryId && (
                  <Button asChild variant="outline" size="sm">
                    <Link href={billPaths.receipt(patient.admissionId, saved.receiptEntryId)}><Printer /> Print receipt</Link>
                  </Button>
                )}
              </>
            )}
            {Number(saved.balance) < 0 && (
              <Button asChild variant="link" size="sm">
                <Link href={billPaths.admission(patient.admissionId)}>Refund the credit on IP billing</Link>
              </Button>
            )}
          </div>
        )}
        <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          {rights.discount && (
            <>
              <Field className="gap-1">
                <FieldLabel htmlFor="dbDiscount" className="text-xs">Discount (₹)</FieldLabel>
                <Input id="dbDiscount" inputMode="decimal" placeholder="0.00" value={discount} onChange={(e) => setDiscount(e.target.value)} />
              </Field>
              {paise(discount) > 0 && (
                <Field className="gap-1">
                  <FieldLabel htmlFor="dbReason" className="text-xs">Reason for the discount</FieldLabel>
                  <Input id="dbReason" maxLength={250} value={reason} onChange={(e) => setReason(e.target.value)} />
                </Field>
              )}
            </>
          )}
          {rights.money && Number(account.depositHeld) > 0 && (
            <Field orientation="horizontal" className="self-end pb-2">
              <Checkbox id="dbDeposit" checked={useDeposit} onCheckedChange={(c) => setUseDeposit(c === true)} />
              <FieldLabel htmlFor="dbDeposit" className="text-xs font-normal">Use the deposit held ({formatRupees(account.depositHeld)}) against the bill</FieldLabel>
            </Field>
          )}
        </div>
        {rights.money && (
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field className="gap-1">
              <FieldLabel htmlFor="dbPayment" className="text-xs">Payment received (₹)</FieldLabel>
              <Input id="dbPayment" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field className="gap-1">
              <FieldLabel className="text-xs">Paid by</FieldLabel>
              <Select value={mode} onValueChange={setMode}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(PAYMENT_MODES).map(([k, m]) => (
                    <SelectItem key={k} value={k}>{m.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {needsReference && (
              <Field className="gap-1">
                <FieldLabel htmlFor="dbRef" className="text-xs">{PAYMENT_MODES[mode].referenceLabel ?? "Transaction no."}</FieldLabel>
                <Input id="dbRef" maxLength={40} value={reference} onChange={(e) => setReference(e.target.value)} />
              </Field>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
          <p className="text-sm">
            {remaining > 0 ? "Still owed after this save: " : remaining < 0 ? "Credit with the patient after this save: " : "Nothing owed after this save"}
            {remaining !== 0 && <span className="font-semibold tabular-nums">{formatRupees(fromPaise(Math.abs(remaining)))}</span>}
          </p>
          <Button type="button" onClick={submit} disabled={pending}>{pending ? "Saving..." : "Save final bill"}</Button>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}
