"use client";

import { useState } from "react";
import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

// Opens by itself every time the screen is opened, when the patient has allergies on record, so they are never missed.
//   allergies: assessmentService.knownAllergies(): { lines, reaction, recordedAt } or null
export function KnownAllergyAlert({ allergies }) {
  const [open, setOpen] = useState(Boolean(allergies));
  if (!allergies) return null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="ring-1 ring-(--sidebar-border)">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive dark:text-stone-100">
            <ShieldAlert className="size-5" aria-hidden="true" /> This patient has allergies
          </DialogTitle>
          <DialogDescription>Recorded earlier. Check them before giving any medicine or food.</DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-1 rounded-md border border-destructive/50 dark:border-stone-100/50 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive dark:text-stone-100">
          {allergies.lines.map((line) => <li key={line}>{line}</li>)}
          {allergies.reaction && <li className="text-xs font-normal">{allergies.reaction}</li>}
        </ul>
        <DialogFooter>
          <Button type="button" onClick={() => setOpen(false)}>I have read this</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
