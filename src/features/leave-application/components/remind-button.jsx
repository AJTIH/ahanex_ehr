"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { BellRing } from "lucide-react";
import { remindLeaveAction } from "@/features/leave-application/actions/leave-application-actions";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { toast } from "sonner";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";

// "Remind": sends the people the application's step is waiting for a bell note and an e-mail copy, at most once a day per application. The server decides again
// who may remind and says why when it cannot ("Already reminded today.").
export function RemindButton({ applicationId, applicationNo }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();

  function remind() {
    startTransition(async () => {
      try {
        const result = await unwrapAction(remindLeaveAction(applicationId));
        toast.success(`Reminder sent for ${applicationNo} (${result.reminded} ${result.reminded === 1 ? "person" : "people"})`);
        router.refresh();
      } catch (error) {
        notifyError("Couldn't send the reminder", error?.message ?? "Something went wrong. Try again.");
      }
    });
  }

  return (
    <Button type="button" size="sm" variant="outline" onClick={remind} disabled={pending || !online} aria-label={`Remind the approvers of ${applicationNo}`}>
      <BellRing />{pending ? "Sending…" : "Remind"}
    </Button>
  );
}
