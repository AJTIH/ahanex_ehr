"use client";

import { Loader2 } from "lucide-react";

/** Full-screen blocking overlay shown while a master form's Server Action is in flight. */
export function SavingOverlay({ show, label = "Saving" }) {
  if (!show) return null;

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="fixed inset-0 z-50 flex items-center justify-center bg-background/70 backdrop-blur-sm"
    >
      <div className="flex flex-col items-center gap-3 rounded-lg border bg-card px-8 py-6 shadow-lg">
        <Loader2 className="size-6 animate-spin text-primary" />
        <p className="text-sm font-medium">{label}. Please wait...</p>
      </div>
    </div>
  );
}
