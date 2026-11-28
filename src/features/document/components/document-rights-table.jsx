"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { saveDocumentRightsAction } from "../actions/document-access-actions";

const COLUMNS = [
  { key: "canView", label: "View" },
  { key: "canPrint", label: "Print" },
  { key: "canDownload", label: "Download" },
  { key: "canSendEmail", label: "E-mail" },
  { key: "canSendWhatsapp", label: "WhatsApp", adminOnly: true },
];

// One switch saves that user's rights at once. The server decides: a switch the actor may not change comes back as an
// error and the row returns to what is stored. WhatsApp is shown disabled unless the actor is an administrator.
export function DocumentRightsTable({ items, canManage, canSwitchWhatsapp }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [busyId, setBusyId] = useState(null);

  function toggle(user, key, value) {
    const next = Object.fromEntries(COLUMNS.map((c) => [c.key, c.key === key ? value : user[c.key]]));
    setBusyId(user.id);
    startTransition(async () => {
      try {
        await unwrapAction(saveDocumentRightsAction(user.id, next));
        notifySaved({ entity: "document rights", isEdit: true });
      } catch (error) {
        notifyError("Couldn't change the right", error.message);
      } finally {
        setBusyId(null);
        router.refresh();
      }
    });
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>User</TableHead>
          {COLUMNS.map((c) => (
            <TableHead key={c.key} className="text-center">{c.label}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.length === 0 && (
          <TableRow>
            <TableCell colSpan={COLUMNS.length + 1} className="text-center text-sm text-muted-foreground">No users found.</TableCell>
          </TableRow>
        )}
        {items.map((user) => (
          <TableRow key={user.id}>
            <TableCell>
              <div className="font-medium">{user.displayName}</div>
              <div className="text-xs text-muted-foreground">{user.username}</div>
            </TableCell>
            {COLUMNS.map((c) => (
              <TableCell key={c.key} className="text-center">
                <Switch
                  aria-label={`${c.label} for ${user.displayName}`}
                  checked={user[c.key]}
                  disabled={!canManage || !online || (pending && busyId === user.id) || (c.adminOnly && !canSwitchWhatsapp)}
                  onCheckedChange={(value) => toggle(user, c.key, value)}
                />
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
