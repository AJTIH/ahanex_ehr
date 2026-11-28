"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { saveFileActionsAction } from "../actions/file-actions";

const OPTIONS = [
  { key: "view", label: "Allow viewing", help: "People with access can open images and PDFs in the viewer." },
  { key: "download", label: "Allow downloading", help: "People with access can save a copy. View-only files can never be downloaded." },
  { key: "delete", label: "Allow deleting", help: "People with access can delete stored files." },
];

// Global switches (they apply to every module that stores files). The server enforces them on every request, so
// turning one off also stops links that were already issued. A module can later set its own value.
export function FileActionsCard({ actions, overrides = [] }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [values, setValues] = useState(actions);
  const [error, setError] = useState(null);
  const changed = OPTIONS.some(({ key }) => values[key] !== actions[key]);

  function save() {
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(saveFileActionsAction(values));
        notifySaved({ entity: "file options", isEdit: true });
        router.refresh();
      } catch (err) {
        setError(err.message);
        notifyError("Couldn't save the file options", err.message);
      }
    });
  }

  return (
    <Card>
      <SavingOverlay show={pending} />
      <CardHeader>
        <CardTitle>File options</CardTitle>
        <CardDescription>Applies to every module unless a module sets its own. Changes take effect immediately.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {OPTIONS.map(({ key, label, help }) => (
          <Field key={key} orientation="horizontal" className="items-start gap-3">
            <Switch id={`file-${key}`} checked={values[key]} onCheckedChange={(checked) => setValues((v) => ({ ...v, [key]: checked }))} disabled={pending} />
            <div className="flex flex-col gap-0.5">
              <FieldLabel htmlFor={`file-${key}`}>{label}</FieldLabel>
              <FieldDescription className="text-xs">{help}</FieldDescription>
            </div>
          </Field>
        ))}

        {overrides.length > 0 && (
          <p className="rounded-md border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
            Some modules have their own setting: {overrides.map((o) => `${o.purpose} (${o.key.replace(".enabled", "")} ${o.value ? "on" : "off"})`).join(", ")}.
          </p>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!online && (
          <p role="status" className="text-sm text-muted-foreground">
            You&apos;re offline — this action requires a connection.
          </p>
        )}
        <div>
          <Button type="button" onClick={save} disabled={!changed || pending || !online}>
            {pending ? "Saving..." : "Save options"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
