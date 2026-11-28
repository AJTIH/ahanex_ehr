"use client";

import { useState, useTransition } from "react";
import { Eye } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { auditDetailAction } from "../actions/audit-actions";

const pretty = (value) => (value == null ? null : JSON.stringify(value, null, 2));

// Opens one audit entry's before / after values. They are fetched when the dialog opens, not for every row of the list.
export function AuditDetailsButton({ id }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  function load(open) {
    if (!open || detail) return;
    setError(null);
    startTransition(async () => {
      try {
        setDetail(await unwrapAction(auditDetailAction(id)));
      } catch (err) {
        setError(err?.message ?? "Could not load the details.");
      }
    });
  }

  const before = detail ? pretty(detail.oldValues) : null;
  const after = detail ? pretty(detail.newValues) : null;

  return (
    <Dialog onOpenChange={load}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Details of audit entry ${id}`}>
          <Eye />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{detail?.eventType ?? "Audit entry"}</DialogTitle>
          <DialogDescription>{detail?.summary ?? "Values recorded with this entry."}</DialogDescription>
        </DialogHeader>
        {pending && <p className="text-sm text-muted-foreground">Loading...</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {detail && !before && !after && <p className="text-sm text-muted-foreground">No before / after values were recorded for this entry.</p>}
        {detail && (before || after) && (
          <div className="grid gap-3 sm:grid-cols-2">
            <section aria-label="Before">
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Before</h3>
              <pre className="max-h-72 overflow-auto rounded-md bg-muted p-2 text-xs">{before ?? "—"}</pre>
            </section>
            <section aria-label="After">
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">After</h3>
              <pre className="max-h-72 overflow-auto rounded-md bg-muted p-2 text-xs">{after ?? "—"}</pre>
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
