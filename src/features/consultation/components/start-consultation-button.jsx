"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Play } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { startConsultationAction } from "../actions/consultation-actions";

// Starts the consultation of a visit (the doctor of the visit only; the server checks) and reloads the page into the form.
export function StartConsultationButton({ visitId }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          try {
            await unwrapAction(startConsultationAction(visitId));
            router.refresh();
          } catch (error) {
            notifyError("Couldn't start the consultation", error?.message);
          }
        })
      }
    >
      <Play /> {pending ? "Starting..." : "Start consultation"}
    </Button>
  );
}
