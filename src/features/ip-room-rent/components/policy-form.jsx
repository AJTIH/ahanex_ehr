"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { updatePolicyAction } from "../actions/room-rent-actions";
import { POLICIES } from "../constants/room-rent-constants";

// The billing policy of the hospital: how a patient's day is counted for room rent. A stay that is already charging keeps the policy it started under.
export function PolicyForm({ initial, canEdit }) {
  const router = useRouter();
  const [policy, setPolicy] = useState(initial.policy);
  const [cutoffTime, setCutoffTime] = useState(initial.cutoffTime);
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();
  const help = POLICIES.find((p) => p.value === policy)?.help;

  function submit(event) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(updatePolicyAction({ policy, cutoffTime }));
        notifySaved({ entity: "billing policy", isEdit: true });
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't save the policy", message);
      }
    });
  }

  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-3">
      <Field className="gap-1">
        <FieldLabel htmlFor="policy" className="text-xs">How is a day counted?</FieldLabel>
        <Select value={policy} onValueChange={setPolicy} disabled={!canEdit}>
          <SelectTrigger id="policy" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {POLICIES.map((p) => (
              <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldDescription className="text-xs">{help}</FieldDescription>
      </Field>
      {policy === "CUTOFF" && (
        <Field className="gap-1">
          <FieldLabel htmlFor="cutoff" className="text-xs">Cut-off time</FieldLabel>
          <Input id="cutoff" type="time" value={cutoffTime} onChange={(e) => setCutoffTime(e.target.value)} disabled={!canEdit} className="w-40" />
        </Field>
      )}
      {error && <FieldError className="text-xs">{error}</FieldError>}
      {canEdit && (
        <div>
          <Button type="submit" disabled={pending}>{pending ? "Saving..." : "Save policy"}</Button>
        </div>
      )}
    </form>
  );
}
