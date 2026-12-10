"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Printer } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { takeAdvanceAction } from "../actions/ip-advance-actions";
import { DEFAULT_DESCRIPTION, INSTRUMENT_BY_TYPE, INSTRUMENT_TYPES, paths } from "../constants/ip-advance-constants";

// A fresh one-time id for the form (the server refuses a second save with the same id, so a double click takes one advance). crypto.randomUUID needs a
// secure page, which an intranet address may not be, so the id is built from getRandomValues.
function newRequestId() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const paise = (text) => {
  const v = String(text ?? "").trim();
  return /^\d{1,8}(\.\d{1,2})?$/.test(v) ? Math.round(Number(v) * 100) : 0;
};

const EMPTY = { cash: "", type: "CHEQUE", instAmount: "", reference: "", bank: "", instDate: "", cardAmount: "", approvalNo: "", last4: "", machine: "", description: DEFAULT_DESCRIPTION };

// Takes one advance: cash, cheque / DD / bank transfer and card in one receipt. The total is the sum of what is typed; the server works it out again.
export function AdvanceForm({ admissionId }) {
  const router = useRouter();
  const [f, setF] = useState(EMPTY);
  const [requestId, setRequestId] = useState(newRequestId);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(null);
  const [pending, startTransition] = useTransition();
  const set = (key) => (event) => setF((cur) => ({ ...cur, [key]: event.target.value }));
  const total = paise(f.cash) + paise(f.instAmount) + paise(f.cardAmount);

  function submit(event) {
    event.preventDefault();
    if (pending) return;
    setError(null);
    setSaved(null);
    const payload = {
      cash: f.cash,
      instrument: { type: paise(f.instAmount) > 0 ? f.type : null, amount: f.instAmount, reference: f.reference, bank: f.bank, date: f.instDate },
      card: { amount: f.cardAmount, approvalNo: f.approvalNo, last4: f.last4, machine: f.machine },
      description: f.description,
      requestId,
    };
    startTransition(async () => {
      try {
        const result = await unwrapAction(takeAdvanceAction(admissionId, payload));
        notifySaved({ entity: "advance", name: result.advanceNo, isEdit: false });
        setSaved(result);
        setF(EMPTY);
        setRequestId(newRequestId());
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't save the advance", message);
      }
    });
  }

  const type = INSTRUMENT_BY_TYPE[f.type];
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Take an advance</CardTitle>
          <span className="ml-auto flex items-baseline gap-2 text-sm text-muted-foreground">
            Total <span className="font-heading text-2xl font-bold tabular-nums text-foreground">{formatRupees((total / 100).toFixed(2))}</span>
          </span>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Field className="max-w-60 gap-1">
            <FieldLabel htmlFor="advCash" className="text-xs font-semibold">Cash (₹)</FieldLabel>
            <Input id="advCash" inputMode="decimal" autoComplete="off" className="text-right tabular-nums" value={f.cash} onChange={set("cash")} placeholder="0.00" />
          </Field>

          <fieldset className="flex flex-col gap-2 rounded-md border p-3">
            <legend className="px-1 text-xs font-semibold">Cheque / DD / Bank transfer</legend>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field className="gap-1">
                <FieldLabel htmlFor="advInstType" className="text-xs">Payment type</FieldLabel>
                <Select value={f.type} onValueChange={(v) => setF((cur) => ({ ...cur, type: v }))}>
                  <SelectTrigger id="advInstType" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {INSTRUMENT_TYPES.map((t) => (
                      <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="advInstAmount" className="text-xs">Amount (₹)</FieldLabel>
                <Input id="advInstAmount" inputMode="decimal" autoComplete="off" className="text-right tabular-nums" value={f.instAmount} onChange={set("instAmount")} placeholder="0.00" />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="advRef" className="text-xs">{type.referenceLabel}</FieldLabel>
                <Input id="advRef" autoComplete="off" maxLength={40} value={f.reference} onChange={set("reference")} />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="advBank" className="text-xs">Bank</FieldLabel>
                <Input id="advBank" autoComplete="off" maxLength={80} value={f.bank} onChange={set("bank")} />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="advInstDate" className="text-xs">Date on the instrument</FieldLabel>
                <Input id="advInstDate" type="date" value={f.instDate} onChange={set("instDate")} />
              </Field>
            </div>
          </fieldset>

          <fieldset className="flex flex-col gap-2 rounded-md border p-3">
            <legend className="px-1 text-xs font-semibold">Credit / Debit card</legend>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field className="gap-1">
                <FieldLabel htmlFor="advCardAmount" className="text-xs">Amount (₹)</FieldLabel>
                <Input id="advCardAmount" inputMode="decimal" autoComplete="off" className="text-right tabular-nums" value={f.cardAmount} onChange={set("cardAmount")} placeholder="0.00" />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="advApproval" className="text-xs">Approval / receipt no.</FieldLabel>
                <Input id="advApproval" autoComplete="off" maxLength={40} value={f.approvalNo} onChange={set("approvalNo")} />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="advLast4" className="text-xs">Last 4 digits of the card</FieldLabel>
                <Input id="advLast4" inputMode="numeric" autoComplete="off" maxLength={4} className="font-mono" value={f.last4} onChange={set("last4")} />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="advMachine" className="text-xs">Swiping machine</FieldLabel>
                <Input id="advMachine" autoComplete="off" maxLength={40} value={f.machine} onChange={set("machine")} />
              </Field>
            </div>
            <FieldDescription className="text-xs">Only the last 4 digits are kept. Never type the full card number, the expiry or the name on the card.</FieldDescription>
          </fieldset>

          <Field className="gap-1">
            <FieldLabel htmlFor="advDescription" className="text-xs">Description</FieldLabel>
            <Input id="advDescription" autoComplete="off" maxLength={150} value={f.description} onChange={set("description")} />
          </Field>

          {error && <FieldError className="text-xs">{error}</FieldError>}
          {saved && (
            <p role="status" className="flex flex-wrap items-center gap-2 rounded-md border border-chart-2/40 bg-chart-2/10 px-3 py-2 text-sm">
              Advance <span className="font-mono font-semibold">{saved.advanceNo}</span> of {formatRupees(saved.total)} saved.
              <Button asChild variant="outline" size="sm">
                <Link href={paths.receipt(saved.id)}>
                  <Printer /> Print the receipt
                </Link>
              </Button>
            </p>
          )}
          <div className="flex items-center gap-2">
            <Button type="submit" disabled={pending || total === 0}>{pending ? "Saving..." : "Save advance"}</Button>
            <Button type="button" variant="outline" disabled={pending} onClick={() => { setF(EMPTY); setError(null); setSaved(null); }}>Clear</Button>
          </div>
        </CardContent>
      </Card>
    </form>
  );
}
