"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { unwrapAction } from "@/lib/action-result";
import { notifyDeleted, notifyError, notifySaved } from "@/lib/notify";
import { ROW_CONFLICT_MESSAGE } from "@/features/profile/lib/profile-constants";
import { SectionHeading } from "./section-heading";

// The card every repeating-row section sits in: a list of entries (a bold title with a pencil, lines of detail under it), an "Add <noun>" link
// in the card header, and per entry Edit / Remove (Restore for a removed one).
// Nothing here knows the fields: `renderItem` ({ title, lines }) and `renderForm` do. Every action is a Server Action that
// checks the right, the person's scope and the row's token again; hiding a button is never the protection.
//   rows         the person's entries, active and removed (each has id, isActive, updatedAt)
//   renderItem   (row) => { title, lines }: the entry's title and its lines of detail (the first is the main one, the rest are muted)
//   renderForm   ({ row, formId, disabled, onSubmit }) => the Dialog's form; `row` is null when adding. onSubmit(values) saves.
//   onAdd(data) / onUpdate(row, data) / onDeactivate(row) / onReactivate(row)   server actions (return { id, updatedAt })
//   noun         "relative" ... for the toasts and the labels; describeRow(row) names one row for screen readers
export function ProfileListSection({
  id,
  title,
  description,
  noun,
  rows,
  renderItem,
  readOnly = false,
  emptyMessage,
  renderForm,
  onAdd,
  onUpdate,
  onDeactivate,
  onReactivate,
  describeRow = () => noun,
}) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [editing, setEditing] = useState(undefined); // undefined = dialog closed, null = adding, a row = editing it
  const [removing, setRemoving] = useState(null);
  const [showRemoved, setShowRemoved] = useState(false);
  const [error, setError] = useState(null);
  const [conflict, setConflict] = useState(false);

  const removedCount = rows.filter((row) => !row.isActive).length;
  const visible = rows.filter((row) => row.isActive || showRemoved);
  const formId = `${id}-form`;

  // Runs one server action; a stale row becomes the Reload notice, any other refusal stays on screen and in a toast.
  function run(call, { toast, closeDialog = false }) {
    setError(null);
    setConflict(false);
    startTransition(async () => {
      try {
        await unwrapAction(call());
        toast();
        if (closeDialog) setEditing(undefined);
        setRemoving(null);
        router.refresh();
      } catch (failure) {
        const message = failure?.message ?? "Something went wrong. Try again.";
        setRemoving(null);
        if (message === ROW_CONFLICT_MESSAGE) setConflict(true);
        else {
          setError(message);
          notifyError("Couldn't save", message);
        }
      }
    });
  }

  const submit = (values) =>
    editing
      ? run(() => onUpdate(editing, { ...values, expectedUpdatedAt: editing.updatedAt }), { toast: () => notifySaved({ entity: noun, isEdit: true }), closeDialog: true })
      : run(() => onAdd(values), { toast: () => notifySaved({ entity: noun }), closeDialog: true });

  const notice = conflict ? (
    <Alert variant="destructive" className="flex flex-col gap-2 border-destructive/40 sm:flex-row sm:items-center sm:justify-between">
      <AlertDescription className="text-destructive">{ROW_CONFLICT_MESSAGE}</AlertDescription>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => {
          setConflict(false);
          setEditing(undefined);
          router.refresh();
        }}
      >
        Reload
      </Button>
    </Alert>
  ) : error ? (
    <Alert variant="destructive" className="border-destructive/40">
      <AlertDescription className="text-destructive">{error}</AlertDescription>
    </Alert>
  ) : null;

  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-24 lg:scroll-mt-[calc(var(--profile-header-h,0px)+1rem)]">
      <SavingOverlay show={pending} />
      <Card className="rounded-2xl shadow-sm [--card-spacing:--spacing(6)]">
        <CardHeader className="border-b border-border/60">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SectionHeading id={id} title={title} description={description} />
            <div className="flex items-center gap-3">
              {removedCount > 0 && (
                <div className="flex items-center gap-2">
                  <Switch id={`${id}-removed`} checked={showRemoved} onCheckedChange={setShowRemoved} />
                  <Label htmlFor={`${id}-removed`} className="text-xs">Show removed ({removedCount})</Label>
                </div>
              )}
              {!readOnly && (
                <Button type="button" variant="link" className="h-auto p-0 font-semibold" onClick={() => { setError(null); setConflict(false); setEditing(null); }} disabled={!online}>
                  <Plus /> Add {noun}
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {editing === undefined && notice}
          {visible.length === 0 ? (
            <p className="text-sm text-muted-foreground">{emptyMessage}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border/60">
              {visible.map((row) => {
                const item = renderItem(row);
                return (
                  <li key={row.id} className={`flex items-start justify-between gap-3 py-4 first:pt-0 last:pb-0 ${row.isActive ? "" : "text-muted-foreground"}`}>
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold break-words">{item.title}</span>
                        {!row.isActive && <Badge variant="outline">Removed</Badge>}
                        {!readOnly && row.isActive && (
                          <Button type="button" variant="ghost" size="icon-sm" className="size-6 rounded-full" aria-label={`Edit ${describeRow(row)}`} title="Edit" onClick={() => { setError(null); setConflict(false); setEditing(row); }} disabled={!online}>
                            <Pencil />
                          </Button>
                        )}
                      </div>
                      {item.lines.filter(Boolean).map((line, index) => (
                        <p key={index} className={index === 0 ? "text-sm" : "text-sm text-muted-foreground"}>{line}</p>
                      ))}
                    </div>
                    {!readOnly && (
                      <div className="flex shrink-0 items-center">
                        {row.isActive ? (
                          <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${describeRow(row)}`} title="Remove" className="text-destructive" onClick={() => setRemoving(row)} disabled={!online}>
                            <Trash2 />
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`Restore ${describeRow(row)}`}
                            onClick={() => run(() => onReactivate(row, { expectedUpdatedAt: row.updatedAt }), { toast: () => notifyDeleted({ entity: noun, verb: "restored" }) })}
                            disabled={!online}
                          >
                            Restore
                          </Button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Dialog open={editing !== undefined} onOpenChange={(open) => { if (!open && !pending) setEditing(undefined); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${noun}` : `Add ${noun}`}</DialogTitle>
            <DialogDescription>{editing ? `Change the details and save.` : `Fill in the details and save.`}</DialogDescription>
          </DialogHeader>
          {editing !== undefined && renderForm({ row: editing, formId, disabled: pending, onSubmit: submit })}
          {notice}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEditing(undefined)} disabled={pending}>Cancel</Button>
            <Button type="submit" form={formId} disabled={pending || !online}>{pending ? "Saving..." : "Save"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={Boolean(removing)} onOpenChange={(open) => { if (!open && !pending) setRemoving(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this {noun}?</AlertDialogTitle>
            <AlertDialogDescription>
              It leaves the list but is kept, and you can bring it back with &quot;Show removed&quot;.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Keep it</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending}
              onClick={(event) => {
                event.preventDefault();
                run(() => onDeactivate(removing, { expectedUpdatedAt: removing.updatedAt }), { toast: () => notifyDeleted({ entity: noun, verb: "removed" }) });
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
