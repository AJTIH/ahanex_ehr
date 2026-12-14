"use client";

import { useState } from "react";
import Link from "next/link";
import { Printer } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PAYMENT_MODES, paths as billPaths } from "@/features/ip-bill/constants/ip-bill-constants";
import { Shell, useSubmit } from "@/features/ip-medicine/components/medicine-dialogs";

// One payment against a discharge bill (the receipt of a cash patient, or a credit patient paying later). `action(admissionId, { payment })` is the server action.
//   patient: { admissionId, ipNo, patientName }; balance: what is owed, as text
export function CollectPaymentDialog({ title, patient, balance, action, onClose }) {
  const [amount, setAmount] = useState(Number(balance) > 0 ? balance : "");
  const [mode, setMode] = useState("CASH");
  const [reference, setReference] = useState("");
  const [saved, setSaved] = useState(null);
  const { error, setError, pending, submit } = useSubmit();

  if (saved) {
    return (
      <Shell title="Payment received" description={`${patient.patientName} · ${patient.ipNo}`} onClose={onClose} pending={false} submitLabel="Done" onSubmit={(e) => { e.preventDefault(); onClose(); }}>
        <p className="text-sm">Receipt <span className="font-mono">{saved.documentNo}</span> saved. {Number(saved.balance) > 0 ? `Still owed: ${saved.balance}.` : "Nothing is owed now."}</p>
        <Button asChild variant="outline" size="sm" className="w-fit">
          <Link href={billPaths.receipt(patient.admissionId, saved.receiptEntryId)} target="_blank"><Printer /> Print receipt</Link>
        </Button>
      </Shell>
    );
  }
  return (
    <Shell
      title={title}
      description={`${patient.patientName} · ${patient.ipNo} · owed ${balance}`}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel="Save payment"
      onSubmit={(e) => {
        e.preventDefault();
        if (!/^\d{1,8}(\.\d{1,2})?$/.test(amount.trim()) || Number(amount) <= 0) return setError("Enter the amount.");
        submit(async () => {
          const result = await unwrapAction(action(patient.admissionId, { payment: { amount: amount.trim(), mode, reference: reference.trim() || null } }));
          notifySaved({ entity: "payment", name: result.documentNo, isEdit: false });
          setSaved(result);
        }, "Couldn't save the payment");
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Field className="gap-1">
          <FieldLabel htmlFor="collectAmount" className="text-xs">Amount</FieldLabel>
          <Input id="collectAmount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field className="gap-1">
          <FieldLabel htmlFor="collectMode" className="text-xs">Mode</FieldLabel>
          <Select value={mode} onValueChange={setMode}>
            <SelectTrigger id="collectMode"><SelectValue /></SelectTrigger>
            <SelectContent>
              {Object.values(PAYMENT_MODES).map((m) => (
                <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field className="gap-1">
          <FieldLabel htmlFor="collectRef" className="text-xs">{PAYMENT_MODES[mode]?.referenceLabel ?? "Reference"}</FieldLabel>
          <Input id="collectRef" value={reference} maxLength={40} onChange={(e) => setReference(e.target.value)} />
        </Field>
      </div>
    </Shell>
  );
}
