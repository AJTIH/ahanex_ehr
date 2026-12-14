"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Banknote, CheckCircle2, CreditCard, Landmark, Printer } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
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
const rupees = (p) => formatRupees((p / 100).toFixed(2));

const QUICK_CASH = ["1000", "2000", "5000", "10000"];
const MODES = [
  { key: "cash", label: "Cash", icon: Banknote },
  { key: "inst", label: "Cheque / DD / Transfer", icon: Landmark },
  { key: "card", label: "Card", icon: CreditCard },
];
const EMPTY = { cash: "", type: "CHEQUE", instAmount: "", reference: "", bank: "", instDate: "", cardAmount: "", approvalNo: "", last4: "", machine: "", description: DEFAULT_DESCRIPTION };

const amountInput = "text-right text-base tabular-nums";

// Takes one advance: cash, cheque / DD / bank transfer and card on one receipt. Choose the ways the patient pays; the receipt summary beside the form adds
// them up (the server works the total out again).
export function AdvanceForm({ admissionId }) {
  const router = useRouter();
  const [f, setF] = useState(EMPTY);
  const [on, setOn] = useState({ cash: true, inst: false, card: false });
  const [requestId, setRequestId] = useState(newRequestId);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(null);
  const [pending, startTransition] = useTransition();
  const set = (key) => (event) => setF((cur) => ({ ...cur, [key]: event.target.value }));

  const cash = on.cash ? paise(f.cash) : 0;
  const inst = on.inst ? paise(f.instAmount) : 0;
  const card = on.card ? paise(f.cardAmount) : 0;
  const total = cash + inst + card;
  const type = INSTRUMENT_BY_TYPE[f.type];
  const lines = [
    { label: "Cash", amount: cash },
    { label: type.label, amount: inst },
    { label: "Card", amount: card },
  ].filter((l) => l.amount > 0);

  // Switching a way of payment off forgets what was typed for it, so a hidden amount can never be saved.
  function toggle(key) {
    const next = !on[key];
    setOn((cur) => ({ ...cur, [key]: next }));
    if (!next) {
      const blank = { cash: { cash: "" }, inst: { instAmount: "", reference: "", bank: "", instDate: "" }, card: { cardAmount: "", approvalNo: "", last4: "", machine: "" } }[key];
      setF((cur) => ({ ...cur, ...blank }));
    }
  }

  function reset() {
    setF(EMPTY);
    setOn({ cash: true, inst: false, card: false });
    setError(null);
    setSaved(null);
  }

  function submit(event) {
    event.preventDefault();
    if (pending) return;
    setError(null);
    setSaved(null);
    const payload = {
      cash: on.cash ? f.cash : "",
      instrument: { type: inst > 0 ? f.type : null, amount: on.inst ? f.instAmount : "", reference: f.reference, bank: f.bank, date: f.instDate },
      card: { amount: on.card ? f.cardAmount : "", approvalNo: f.approvalNo, last4: f.last4, machine: f.machine },
      description: f.description,
      requestId,
    };
    startTransition(async () => {
      try {
        const result = await unwrapAction(takeAdvanceAction(admissionId, payload));
        notifySaved({ entity: "advance", name: result.advanceNo, isEdit: false });
        reset();
        setSaved(result);
        setRequestId(newRequestId());
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't save the advance", message);
      }
    });
  }

  return (
    <form onSubmit={submit} className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Receive an advance</CardTitle>
          <span className="ml-auto text-xs text-muted-foreground">Choose how the patient pays. More than one is allowed on one receipt.</span>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div role="group" aria-label="Ways of payment" className="grid gap-2 sm:grid-cols-3">
            {MODES.map((m) => (
              <Button key={m.key} type="button" size="lg" variant={on[m.key] ? "default" : "outline"} aria-pressed={on[m.key]} className="h-12 justify-start gap-2" onClick={() => toggle(m.key)}>
                <m.icon /> {m.label}
              </Button>
            ))}
          </div>

          {!on.cash && !on.inst && !on.card && <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">Choose at least one way of payment above.</p>}

          {on.cash && (
            <section aria-labelledby="advCashTitle" className="flex flex-col gap-2 rounded-lg border p-3">
              <h3 id="advCashTitle" className="flex items-center gap-2 text-sm font-semibold"><Banknote className="size-4 text-chart-2" /> Cash</h3>
              <Field className="max-w-xs gap-1">
                <FieldLabel htmlFor="advCash" className="text-xs">Amount (₹)</FieldLabel>
                <Input id="advCash" autoFocus inputMode="decimal" autoComplete="off" className={amountInput} value={f.cash} onChange={set("cash")} placeholder="0.00" />
              </Field>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick cash amounts">
                {QUICK_CASH.map((q) => (
                  <Button key={q} type="button" size="sm" variant="outline" className="tabular-nums" onClick={() => setF((cur) => ({ ...cur, cash: q }))}>
                    ₹{Number(q).toLocaleString("en-IN")}
                  </Button>
                ))}
              </div>
            </section>
          )}

          {on.inst && (
            <section aria-labelledby="advInstTitle" className="flex flex-col gap-2 rounded-lg border p-3">
              <h3 id="advInstTitle" className="flex items-center gap-2 text-sm font-semibold"><Landmark className="size-4 text-chart-1" /> Cheque / DD / Bank transfer</h3>
              <div className="flex flex-wrap items-end gap-3">
                <Field className="w-44 gap-1">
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
                <Field className="w-32 gap-1">
                  <FieldLabel htmlFor="advInstAmount" className="text-xs">Amount (₹)</FieldLabel>
                  <Input id="advInstAmount" inputMode="decimal" autoComplete="off" className={amountInput} value={f.instAmount} onChange={set("instAmount")} placeholder="0.00" />
                </Field>
                <Field className="w-44 gap-1">
                  <FieldLabel htmlFor="advRef" className="text-xs">{type.referenceLabel}</FieldLabel>
                  <Input id="advRef" autoComplete="off" maxLength={40} value={f.reference} onChange={set("reference")} />
                </Field>
                <Field className="w-44 gap-1">
                  <FieldLabel htmlFor="advBank" className="text-xs">Bank</FieldLabel>
                  <Input id="advBank" autoComplete="off" maxLength={80} value={f.bank} onChange={set("bank")} />
                </Field>
                <Field className="w-40 gap-1">
                  <FieldLabel htmlFor="advInstDate" className="text-xs">Date on the instrument</FieldLabel>
                  <Input id="advInstDate" type="date" value={f.instDate} onChange={set("instDate")} />
                </Field>
              </div>
            </section>
          )}

          {on.card && (
            <section aria-labelledby="advCardTitle" className="flex flex-col gap-2 rounded-lg border p-3">
              <h3 id="advCardTitle" className="flex items-center gap-2 text-sm font-semibold"><CreditCard className="size-4 text-chart-4" /> Credit / Debit card</h3>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Field className="gap-1">
                  <FieldLabel htmlFor="advCardAmount" className="text-xs">Amount (₹)</FieldLabel>
                  <Input id="advCardAmount" inputMode="decimal" autoComplete="off" className={amountInput} value={f.cardAmount} onChange={set("cardAmount")} placeholder="0.00" />
                </Field>
                <Field className="gap-1">
                  <FieldLabel htmlFor="advApproval" className="text-xs">Approval / receipt no.</FieldLabel>
                  <Input id="advApproval" autoComplete="off" maxLength={40} value={f.approvalNo} onChange={set("approvalNo")} />
                </Field>
                <Field className="gap-1">
                  <FieldLabel htmlFor="advLast4" className="text-xs">Last 4 digits</FieldLabel>
                  <Input id="advLast4" inputMode="numeric" autoComplete="off" maxLength={4} className="font-mono" value={f.last4} onChange={set("last4")} />
                </Field>
                <Field className="gap-1">
                  <FieldLabel htmlFor="advMachine" className="text-xs">Swiping machine</FieldLabel>
                  <Input id="advMachine" autoComplete="off" maxLength={40} value={f.machine} onChange={set("machine")} />
                </Field>
              </div>
              <FieldDescription className="text-xs">Only the last 4 digits are kept. Never type the full card number, the expiry or the name on the card.</FieldDescription>
            </section>
          )}

          <Field className="gap-1">
            <FieldLabel htmlFor="advDescription" className="text-xs">Description</FieldLabel>
            <Input id="advDescription" autoComplete="off" maxLength={150} value={f.description} onChange={set("description")} />
          </Field>
        </CardContent>
      </Card>

      <aside className="flex flex-col gap-3 xl:sticky xl:top-0">
        <Card size="sm">
          <CardHeader className="border-b">
            <CardTitle>Receipt</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <ul className="flex min-h-10 flex-col gap-1.5 text-sm">
              {lines.length === 0 && <li className="text-muted-foreground">Nothing entered yet.</li>}
              {lines.map((l) => (
                <li key={l.label} className="flex justify-between gap-2">
                  <span className="text-muted-foreground">{l.label}</span>
                  <span className="font-medium tabular-nums">{rupees(l.amount)}</span>
                </li>
              ))}
            </ul>
            <Separator />
            <p className="flex items-baseline justify-between gap-2" aria-live="polite">
              <span className="text-sm text-muted-foreground">Total advance</span>
              <span className="font-heading text-3xl font-bold tabular-nums">{rupees(total)}</span>
            </p>
            {error && <FieldError className="text-xs">{error}</FieldError>}
            <Button type="submit" size="lg" disabled={pending || total === 0}>{pending ? "Saving..." : "Save advance"}</Button>
            <Button type="button" variant="ghost" disabled={pending} onClick={reset}>Clear</Button>
          </CardContent>
        </Card>
        {saved && (
          <p role="status" className="flex flex-col gap-2 rounded-lg border border-chart-2/40 bg-chart-2/10 p-3 text-sm">
            <span className="flex items-center gap-2 font-medium"><CheckCircle2 className="size-4 text-chart-2" /> Advance saved</span>
            <span>
              <span className="font-mono font-semibold">{saved.advanceNo}</span> · {formatRupees(saved.total)}
            </span>
            <Button asChild variant="outline" size="sm" className="self-start">
              <Link href={paths.receipt(saved.id)}>
                <Printer /> Print the receipt
              </Link>
            </Button>
          </p>
        )}
      </aside>
    </form>
  );
}
