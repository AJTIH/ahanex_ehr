"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { saveDocUnlockMinutesAction } from "../actions/security-actions";
import { DOC_UNLOCK_RANGE } from "../validations/security-validation";

export function SecuritySettingsForm({ docUnlockMinutes, canManage }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [minutes, setMinutes] = useState(String(docUnlockMinutes));
  const [error, setError] = useState(null);
  const disabled = pending || !canManage || !online;
  const minutesChanged = String(minutes).trim() !== String(docUnlockMinutes);

  function save() {
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(saveDocUnlockMinutesAction({ minutes }));
        notifySaved({ entity: "security settings", isEdit: true });
        router.refresh();
      } catch (err) {
        setError(err.message);
        notifyError("Couldn't save the security settings", err.message);
      }
    });
  }

  return (
    <div className="relative flex flex-col gap-6">
      <SavingOverlay show={pending} />

      <Field className="max-w-xs">
        <FieldLabel htmlFor="doc-unlock-minutes">Document unlock time (minutes)</FieldLabel>
        <Input
          id="doc-unlock-minutes"
          type="number"
          inputMode="numeric"
          min={DOC_UNLOCK_RANGE.min}
          max={DOC_UNLOCK_RANGE.max}
          value={minutes}
          onChange={(event) => setMinutes(event.target.value)}
          disabled={disabled}
        />
        <FieldDescription className="text-xs">
          After entering a one-time code, the Document module stays open this long ({DOC_UNLOCK_RANGE.min}–{DOC_UNLOCK_RANGE.max}).
        </FieldDescription>
      </Field>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!online && <p role="status" className="text-sm text-muted-foreground">You&apos;re offline — this action requires a connection.</p>}
      {!canManage && <p className="text-sm text-muted-foreground">You can view these settings but not change them.</p>}
      <div>
        <Button type="button" onClick={save} disabled={disabled || !minutesChanged}>
          {pending ? "Saving..." : "Save settings"}
        </Button>
      </div>
    </div>
  );
}
