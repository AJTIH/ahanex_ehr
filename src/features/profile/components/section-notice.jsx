"use client";

import { useRouter } from "next/navigation";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { SECTION_CONFLICT_MESSAGE } from "./use-section-save";

// What a section shows under its fields after a refused save: a stale section (with a Reload button that brings the newest data)
// or any other message from the server. `onReload` (from useSectionSave) runs first, so a form kept dirty over newer server data can take it.
export function SectionNotice({ conflict, error, onReload }) {
  const router = useRouter();
  if (conflict) {
    return (
      <Alert variant="destructive" className="col-span-full flex flex-col gap-2 border-destructive/40 sm:flex-row sm:items-center sm:justify-between">
        <AlertDescription className="text-destructive">{SECTION_CONFLICT_MESSAGE}</AlertDescription>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            onReload?.();
            router.refresh();
          }}
        >
          Reload
        </Button>
      </Alert>
    );
  }
  if (error) {
    return (
      <Alert variant="destructive" className="border-destructive/40">
        <AlertDescription className="text-destructive">{error}</AlertDescription>
      </Alert>
    );
  }
  return null;
}
