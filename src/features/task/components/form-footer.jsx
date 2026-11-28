"use client";

import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useOnlineStatus } from "@/hooks/use-online-status";

// Design-phase submit: the form validates with its zod schema, then tells the user nothing was stored (the task
// engine and its server actions do not exist yet) and returns to the list. Replace with a server action later.
export function useDesignPreviewSubmit({ entity, backHref }) {
  const router = useRouter();
  return function onValid() {
    toast.success(`${entity} looks good`, { description: "Design preview — nothing was saved. Saving arrives with the task engine." });
    router.push(backHref);
  };
}

// Submit / cancel row with the standard offline notice (every write needs a live connection).
export function FormFooter({ submitLabel, submitting = false }) {
  const router = useRouter();
  const online = useOnlineStatus();
  return (
    <>
      {!online && (
        <p role="status" className="text-sm text-muted-foreground">
          You&apos;re offline — this action requires a connection.
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center [&>button]:max-sm:w-full">
        <Button type="submit" disabled={submitting || !online}>
          {submitting ? "Saving..." : submitLabel}
        </Button>
        <Button type="button" variant="outline" onClick={() => router.back()}>
          Cancel
        </Button>
      </div>
    </>
  );
}
