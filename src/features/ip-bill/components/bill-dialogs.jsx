"use client";

import { useState } from "react";
import { unwrapAction } from "@/lib/action-result";
import { notifySaved } from "@/lib/notify";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Shell, useSubmit } from "@/features/ip-medicine/components/medicine-dialogs";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { addAuthAction, adjustDepositAction, giveDiscountAction, receiveMoneyAction, refundMoneyAction, updateAuthAction } from "../actions/ip-bill-actions";
import { AUTH_STATUSES, ENTRY_TYPES, PAYMENT_MODES } from "../constants/ip-bill-constants";

function AmountField({ id, label = "Amount", value, onChange, hint }) {
  return (
    <Field className="gap-1">
      <FieldLabel htmlFor={id} className="text-xs">{label}</FieldLabel>
      <Input id={id} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} placeholder="0.00" autoFocus />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </Field>
  );
}

function ModeFields({ mode, setMode, reference, setReference }) {
  return (
    <div className="grid grid-cols-2 gap-3">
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
      {PAYMENT_MODES[mode]?.needsReference && (
        <Field className="gap-1">
          <FieldLabel htmlFor="billRef" className="text-xs">Transaction no.</FieldLabel>
          <Input id="billRef" maxLength={40} value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
      )}
    </div>
  );
}

// Money received: an advance, a deposit or a payment against what is outstanding.
export function ReceiveDialog({ admission, account, initialType, onClose }) {
  const [type, setType] = useState(initialType);
  const [amount, setAmount] = useState(initialType === "PAYMENT" && Number(account.maxPayment) > 0 ? account.maxPayment : "");
  const [mode, setMode] = useState("CASH");
  const [reference, setReference] = useState("");
  const { error, pending, submit } = useSubmit(onClose);
  return (
    <Shell
      title="Receive money"
      description={`${admission.ipNo} · outstanding ${formatRupees(account.maxPayment)}`}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel="Receive"
      onSubmit={(e) => {
        e.preventDefault();
        submit(async () => {
          const r = await unwrapAction(receiveMoneyAction(admission.id, { type, amount, mode, reference }));
          notifySaved({ entity: "receipt", name: r.documentNo, isEdit: false });
        }, "Couldn't receive the money");
      }}
    >
      <Field className="gap-1">
        <FieldLabel className="text-xs">What is it</FieldLabel>
        <Select value={type} onValueChange={setType}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            {["ADVANCE", "DEPOSIT", "PAYMENT"].map((t) => (
              <SelectItem key={t} value={t}>{ENTRY_TYPES[t].label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">{ENTRY_TYPES[type].help}</p>
      </Field>
      <AmountField id="billAmount" value={amount} onChange={setAmount} hint={type === "PAYMENT" ? `Up to ${formatRupees(account.maxPayment)}` : undefined} />
      <ModeFields mode={mode} setMode={setMode} reference={reference} setReference={setReference} />
    </Shell>
  );
}

// Money given back: the credit the patient has, or the deposit held.
export function RefundDialog({ admission, account, onClose }) {
  const [source, setSource] = useState(Number(account.refundable) > 0 ? "ADVANCE" : "DEPOSIT");
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState("CASH");
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const { error, pending, submit } = useSubmit(onClose);
  const limit = source === "DEPOSIT" ? account.depositHeld : account.refundable;
  return (
    <Shell
      title="Give money back"
      description={`${admission.ipNo} · credit ${formatRupees(account.refundable)} · deposit held ${formatRupees(account.depositHeld)}`}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel="Refund"
      destructive
      onSubmit={(e) => {
        e.preventDefault();
        submit(async () => {
          const r = await unwrapAction(refundMoneyAction(admission.id, { source, amount, mode, reference, reason }));
          notifySaved({ entity: "refund", name: r.documentNo, isEdit: false });
        }, "Couldn't refund");
      }}
    >
      <Field className="gap-1">
        <FieldLabel className="text-xs">Refund of</FieldLabel>
        <Select value={source} onValueChange={setSource}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ADVANCE">Excess paid (credit)</SelectItem>
            <SelectItem value="DEPOSIT">Security deposit</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <AmountField id="refundAmount" value={amount} onChange={setAmount} hint={`At most ${formatRupees(limit)}`} />
      <ModeFields mode={mode} setMode={setMode} reference={reference} setReference={setReference} />
      <Field className="gap-1">
        <FieldLabel htmlFor="refundReason" className="text-xs">Reason</FieldLabel>
        <Textarea id="refundReason" rows={2} maxLength={250} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Shell>
  );
}

export function AdjustDepositDialog({ admission, account, onClose }) {
  const max = Math.min(Number(account.depositHeld), Number(account.maxPayment));
  const [amount, setAmount] = useState(max > 0 ? max.toFixed(2) : "");
  const [reason, setReason] = useState("");
  const { error, pending, submit } = useSubmit(onClose);
  return (
    <Shell
      title="Adjust the deposit against the bill"
      description={`${admission.ipNo} · held ${formatRupees(account.depositHeld)} · outstanding ${formatRupees(account.maxPayment)}`}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel="Adjust"
      onSubmit={(e) => {
        e.preventDefault();
        submit(async () => {
          await unwrapAction(adjustDepositAction(admission.id, { amount, reason }));
          notifySaved({ entity: "deposit adjustment", name: admission.ipNo, isEdit: false });
        }, "Couldn't adjust the deposit");
      }}
    >
      <AmountField id="adjAmount" value={amount} onChange={setAmount} hint={`At most ${formatRupees(max)}`} />
      <Field className="gap-1">
        <FieldLabel htmlFor="adjReason" className="text-xs">Note (optional)</FieldLabel>
        <Input id="adjReason" maxLength={250} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Shell>
  );
}

export function DiscountDialog({ admission, account, onClose }) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const { error, pending, submit } = useSubmit(onClose);
  return (
    <Shell
      title="Discount on the whole account"
      description={`${admission.ipNo} · can be given up to ${formatRupees(account.discountable)}`}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel="Give discount"
      onSubmit={(e) => {
        e.preventDefault();
        submit(async () => {
          await unwrapAction(giveDiscountAction(admission.id, { amount, reason }));
          notifySaved({ entity: "discount", name: admission.ipNo, isEdit: false });
        }, "Couldn't give the discount");
      }}
    >
      <AmountField id="discAmount" value={amount} onChange={setAmount} />
      <Field className="gap-1">
        <FieldLabel htmlFor="discReason" className="text-xs">Reason</FieldLabel>
        <Textarea id="discReason" rows={2} maxLength={250} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Shell>
  );
}

// Adds or updates an insurance authorization of the admission.
export function AuthDialog({ admission, auth, onClose }) {
  const [insurer, setInsurer] = useState(auth?.insurer ?? "");
  const [policyNo, setPolicyNo] = useState(auth?.policyNo ?? "");
  const [authNo, setAuthNo] = useState(auth?.authNo ?? "");
  const [approved, setApproved] = useState(auth?.approvedAmount ?? "");
  const [status, setStatus] = useState(auth?.status ?? "PENDING");
  const [remarks, setRemarks] = useState(auth?.remarks ?? "");
  const { error, pending, submit } = useSubmit(onClose);
  return (
    <Shell
      title={auth ? "Update the insurance authorization" : "Add an insurance authorization"}
      description={`${admission.ipNo}. The insurer's approval is kept as a record; the claim itself is not handled here.`}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel="Save"
      onSubmit={(e) => {
        e.preventDefault();
        const payload = { insurer, policyNo, authNo, approvedAmount: approved, status, remarks };
        submit(async () => {
          await unwrapAction(auth ? updateAuthAction(admission.id, auth.id, payload) : addAuthAction(admission.id, payload));
          notifySaved({ entity: "authorization", name: insurer, isEdit: Boolean(auth) });
        }, "Couldn't save the authorization");
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field className="gap-1">
          <FieldLabel htmlFor="authInsurer" className="text-xs">Insurer / TPA</FieldLabel>
          <Input id="authInsurer" maxLength={120} value={insurer} disabled={Boolean(auth)} onChange={(e) => setInsurer(e.target.value)} />
        </Field>
        <Field className="gap-1">
          <FieldLabel htmlFor="authPolicy" className="text-xs">Policy no.</FieldLabel>
          <Input id="authPolicy" maxLength={40} value={policyNo} disabled={Boolean(auth)} onChange={(e) => setPolicyNo(e.target.value)} />
        </Field>
        <Field className="gap-1">
          <FieldLabel htmlFor="authNo" className="text-xs">Authorization no.</FieldLabel>
          <Input id="authNo" maxLength={40} value={authNo} onChange={(e) => setAuthNo(e.target.value)} />
        </Field>
        <Field className="gap-1">
          <FieldLabel htmlFor="authAmount" className="text-xs">Approved amount</FieldLabel>
          <Input id="authAmount" inputMode="decimal" value={approved} onChange={(e) => setApproved(e.target.value)} />
        </Field>
      </div>
      <Field className="gap-1">
        <FieldLabel className="text-xs">Status</FieldLabel>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            {AUTH_STATUSES.map((s) => (
              <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field className="gap-1">
        <FieldLabel htmlFor="authRemarks" className="text-xs">Remarks</FieldLabel>
        <Input id="authRemarks" maxLength={250} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
      </Field>
    </Shell>
  );
}
