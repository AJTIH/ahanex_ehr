"use client";

import { useEffect, useState } from "react";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { SectionHeading } from "./section-heading";

const TICK_MS = 4000;

// The card every profile section sits in.
//
// With a `view` (every editable section) the card only SHOWS the saved values, and a pencil in its top right corner opens a dialog that
// holds the form (`children`) with Cancel and Save. A section the viewer may not edit (`readOnly`) has no pencil and no form at all.
// Without a `view` the card just shows `children` (the Restricted notice of the sensitive sections).
//
// `onSubmit` is the form's submit handler; `onCancel` puts the form back to the saved values when the dialog is closed without saving.
// `savedAt` is any value that changes with each successful save (a timestamp): the dialog closes and a "Saved ✓" tick shows for a few seconds.
export function ProfileSection({ id, title, description, readOnly = false, dirty = false, saving = false, savedAt = null, onSubmit, onCancel, view, children }) {
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [hiddenFor, setHiddenFor] = useState(null);
  const showTick = Boolean(savedAt) && hiddenFor !== savedAt && !dirty;
  const editable = view !== undefined && !readOnly;

  // A save went through (savedAt changed): the dialog is done. Adjusted while rendering, not in an effect.
  const [seenSavedAt, setSeenSavedAt] = useState(savedAt);
  if (savedAt !== seenSavedAt) {
    setSeenSavedAt(savedAt);
    if (savedAt) setOpen(false);
  }

  useEffect(() => {
    if (!savedAt) return undefined;
    const timer = setTimeout(() => setHiddenFor(savedAt), TICK_MS);
    return () => clearTimeout(timer);
  }, [savedAt]);

  // Closing or reloading the tab with unsaved changes asks first.
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function changeOpen(next) {
    if (next) {
      setOpen(true);
      return;
    }
    if (saving) return; // never close over a save in flight
    onCancel?.();
    setOpen(false);
  }

  const formId = `${id}-form`;
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-24 lg:scroll-mt-[calc(var(--profile-header-h,0px)+1rem)]">
      <SavingOverlay show={saving} />
      <Card className="rounded-2xl shadow-sm [--card-spacing:--spacing(6)]">
        <CardHeader className="border-b border-border/60">
          <div className="flex items-start justify-between gap-3">
            <SectionHeading id={id} title={title} description={description} />
            <div className="flex shrink-0 items-center gap-2">
              <span role="status" aria-live="polite" className="text-sm font-medium text-primary">
                {showTick ? "Saved ✓" : ""}
              </span>
              {editable && (
                <Button type="button" variant="ghost" size="icon" className="rounded-full" aria-label={`Edit ${title.toLowerCase()}`} title="Edit" onClick={() => changeOpen(true)} disabled={!online}>
                  <Pencil />
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">{view !== undefined ? view : children}</CardContent>
      </Card>

      {editable && (
        <Dialog open={open} onOpenChange={changeOpen}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              {description && <DialogDescription>{description}</DialogDescription>}
            </DialogHeader>
            <form id={formId} onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
              {children}
            </form>
            <DialogFooter className="items-center sm:justify-between">
              <div className="flex flex-col gap-0.5 text-sm">
                {dirty && <span className="text-muted-foreground">You have unsaved changes in this section.</span>}
                {!online && <span className="text-muted-foreground">You&apos;re offline — this action requires a connection.</span>}
              </div>
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                <Button type="button" variant="outline" onClick={() => changeOpen(false)} disabled={saving}>Cancel</Button>
                <Button type="submit" form={formId} className="sm:min-w-28" disabled={saving || !online}>
                  {saving ? "Saving..." : "Save"}
                </Button>
              </div>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
