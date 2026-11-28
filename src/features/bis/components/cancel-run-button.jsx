"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { XCircle } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { cancelBisFetchRunAction } from "@/features/bis/actions/bis-fetch-actions";
import { Button } from "@/components/ui/button";

// Cancels a fetch that is still waiting in the queue (a running one is left to finish).
export function CancelRunButton({ runId }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function cancel() {
    startTransition(async () => {
      try {
        await unwrapAction(cancelBisFetchRunAction(runId));
        router.refresh();
      } catch (err) {
        notifyError("Could not cancel", err.message);
      }
    });
  }

  return (
    <Button type="button" variant="ghost" size="icon-sm" disabled={pending} onClick={cancel} aria-label={`Cancel fetch #${runId}`} title="Cancel (still waiting)">
      <XCircle />
    </Button>
  );
}
