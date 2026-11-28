"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { grantDocumentAccessAction, revokeDocumentGrantAction } from "../actions/document-access-actions";

const when = (value) => (value ? new Date(value).toLocaleString() : "—");

// One-time or time-limited access to this secure document, for one user at a time. The server checks the grant on every
// open (and uses a one-time grant up), so this list only shows and changes what is stored.
export function DocumentGrantsPanel({ documentId, grants, canManage }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [username, setUsername] = useState("");
  const [mode, setMode] = useState("ONCE");
  const [expiresAt, setExpiresAt] = useState("");
  const [error, setError] = useState(null);

  function grant(event) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        // datetime-local has no zone: turn it into an exact moment from the browser's own zone.
        const iso = mode === "UNTIL" && expiresAt ? new Date(expiresAt).toISOString() : "";
        await unwrapAction(grantDocumentAccessAction({ documentId, username, mode, expiresAt: iso }));
        notifySaved({ entity: "access", isEdit: false });
        setUsername("");
        setExpiresAt("");
        router.refresh();
      } catch (err) {
        setError(err.message);
      }
    });
  }

  function revoke(id) {
    startTransition(async () => {
      try {
        await unwrapAction(revokeDocumentGrantAction(documentId, id));
        router.refresh();
      } catch (err) {
        notifyError("Couldn't revoke the access", err.message);
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Access grants</CardTitle>
        <CardDescription>One-time or time-limited access to this secure document. Administrators need no grant.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {canManage && (
          <form onSubmit={grant} className="flex flex-col gap-3">
            <Field>
              <FieldLabel htmlFor="grant-username">Username</FieldLabel>
              <Input id="grant-username" value={username} onChange={(e) => setUsername(e.target.value)} required maxLength={100} autoComplete="off" />
            </Field>
            <Field>
              <FieldLabel>Access</FieldLabel>
              <Select value={mode} onValueChange={setMode}>
                <SelectTrigger aria-label="Access type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ONCE">Open one time</SelectItem>
                  <SelectItem value="UNTIL">Until a date and time</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            {mode === "UNTIL" && (
              <Field>
                <FieldLabel htmlFor="grant-until">Ends at</FieldLabel>
                <Input id="grant-until" type="datetime-local" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} required />
              </Field>
            )}
            {error && <FieldError>{error}</FieldError>}
            <div>
              <Button type="submit" disabled={pending || !online || !username.trim()}>{pending ? "Saving..." : "Grant access"}</Button>
            </div>
          </form>
        )}

        {grants.length === 0 ? (
          <p className="text-sm text-muted-foreground">No access has been granted yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {grants.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm">
                <div className="min-w-0">
                  <div className="font-medium">{g.displayName} <span className="font-normal text-muted-foreground">({g.username})</span></div>
                  <div className="text-xs text-muted-foreground">
                    {g.mode === "ONCE" ? (g.usedAt ? `Used ${when(g.usedAt)}` : "One time, not used yet") : `Until ${when(g.expiresAt)}`}
                    {g.revokedAt ? ` · revoked ${when(g.revokedAt)}` : ""}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={g.live ? "default" : "outline"}>{g.live ? "Live" : "Ended"}</Badge>
                  {canManage && g.live && (
                    <Button type="button" size="sm" variant="outline" disabled={pending || !online} onClick={() => revoke(g.id)}>Revoke</Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
