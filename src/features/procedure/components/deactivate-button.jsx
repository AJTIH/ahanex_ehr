"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyDeleted, notifyError } from "@/lib/notify";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

// The red bin icon at the end of a table row. A master row is never removed: it is deactivated, so old bills keep their history.
// `action(id)` is the deactivate Server Action; `entity` is the lower-case singular noun ("procedure").
export function DeactivateButton({ id, name, entity, action }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  function onConfirm(event) {
    event.preventDefault(); // stay open until the action has answered, so a failure has somewhere to show
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(action(id));
        setOpen(false);
        notifyDeleted({ entity, name, verb: "deactivated" });
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError(`Couldn't deactivate ${entity}`, message);
      }
    });
  }

  return (
    <>
      <Button type="button" variant="ghost" size="icon-sm" aria-label={`Deactivate ${name}`} className="text-destructive hover:text-destructive" onClick={() => setOpen(true)}>
        <Trash2 />
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate {name}?</AlertDialogTitle>
            <AlertDialogDescription>
              It will no longer be offered for new entries. Bills already saved keep it, and you can switch it on again by editing it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={onConfirm} disabled={pending}>
              {pending ? "Deactivating..." : "Deactivate"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
