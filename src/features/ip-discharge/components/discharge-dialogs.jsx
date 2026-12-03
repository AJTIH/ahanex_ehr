"use client";

import { useState } from "react";
import { unwrapAction } from "@/lib/action-result";
import { notifySaved } from "@/lib/notify";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Shell, useSubmit } from "@/features/ip-medicine/components/medicine-dialogs";
import { clearAction, completeDischargeAction, startDischargeAction } from "../actions/ip-discharge-actions";
import { CLEARANCE_LABELS, DISCHARGE_TYPES } from "../constants/discharge-constants";

// The doctor decides the patient is ready: choose the type of discharge.
export function StartDialog({ admission, onClose }) {
  const [type, setType] = useState("NORMAL");
  const [note, setNote] = useState("");
  const { error, pending, submit } = useSubmit(onClose);
  return (
    <Shell
      title="Start the discharge"
      description={`${admission.ipNo} · ${admission.patientName}. The summary starts with what the record holds; the doctor completes and approves it.`}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel="Start discharge"
      onSubmit={(e) => {
        e.preventDefault();
        submit(async () => {
          await unwrapAction(startDischargeAction({ admissionId: admission.id, type, typeNote: note }));
          notifySaved({ entity: "discharge", name: admission.ipNo, isEdit: false });
        }, "Couldn't start the discharge");
      }}
    >
      <Field className="gap-1">
        <FieldLabel className="text-xs">Type of discharge</FieldLabel>
        <Select value={type} onValueChange={setType}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            {DISCHARGE_TYPES.map((t) => (
              <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field className="gap-1">
        <FieldLabel htmlFor="dischNote" className="text-xs">Detail (optional)</FieldLabel>
        <Input id="dischNote" maxLength={250} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Transferred to which hospital, cause of death, who took the patient ..." />
      </Field>
    </Shell>
  );
}

// A clearance. A billing clearance with money open needs the override reason (the service refuses it without one).
export function ClearDialog({ admission, kind, onClose }) {
  const [note, setNote] = useState("");
  const [override, setOverride] = useState("");
  const { error, pending, submit } = useSubmit(onClose);
  return (
    <Shell
      title={CLEARANCE_LABELS[kind]}
      description={`${admission.ipNo} · ${admission.patientName}`}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel="Give clearance"
      onSubmit={(e) => {
        e.preventDefault();
        submit(async () => {
          await unwrapAction(clearAction(admission.id, { kind, note, overrideReason: override }));
          notifySaved({ entity: "clearance", name: CLEARANCE_LABELS[kind], isEdit: false });
        }, "Couldn't give the clearance");
      }}
    >
      <Field className="gap-1">
        <FieldLabel htmlFor="clearNote" className="text-xs">Note (optional)</FieldLabel>
        <Input id="clearNote" maxLength={250} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {kind === "BILLING" && (
        <Field className="gap-1">
          <FieldLabel htmlFor="clearOverride" className="text-xs">Reason, only if money is still open</FieldLabel>
          <Textarea id="clearOverride" rows={2} maxLength={250} value={override} onChange={(e) => setOverride(e.target.value)} />
          <FieldDescription className="text-xs">Needs the override right. Leave empty when the account is clear.</FieldDescription>
        </Field>
      )}
    </Shell>
  );
}

// The patient leaves. With the override reason, the clearances still open are skipped (and recorded).
export function CompleteDialog({ admission, missing, canOverride, onClose }) {
  const [override, setOverride] = useState("");
  const { error, setError, pending, submit } = useSubmit(onClose);
  return (
    <Shell
      title="Discharge the patient"
      description={`${admission.ipNo} · ${admission.patientName}. The room rent is finished, the bed is released and the admission closes.`}
      onClose={onClose}
      pending={pending}
      error={error}
      submitLabel="Discharge"
      destructive
      onSubmit={(e) => {
        e.preventDefault();
        if (missing.length > 0 && !override.trim()) return setError("Give the clearances first, or the reason to go ahead without them.");
        submit(async () => {
          await unwrapAction(completeDischargeAction(admission.id, { overrideReason: override }));
          notifySaved({ entity: "discharge", name: admission.ipNo, isEdit: true });
        }, "Couldn't complete the discharge");
      }}
    >
      {missing.length > 0 && <p className="text-sm text-muted-foreground">Still open: {missing.map((k) => CLEARANCE_LABELS[k]).join(", ")}.</p>}
      {canOverride && (
        <Field className="gap-1">
          <FieldLabel htmlFor="completeOverride" className="text-xs">Reason to go ahead with something still open (optional)</FieldLabel>
          <Textarea id="completeOverride" rows={2} maxLength={250} value={override} onChange={(e) => setOverride(e.target.value)} />
          <FieldDescription className="text-xs">For a patient who has already left (death, LAMA, absconded ...). It is recorded with your name.</FieldDescription>
        </Field>
      )}
    </Shell>
  );
}
