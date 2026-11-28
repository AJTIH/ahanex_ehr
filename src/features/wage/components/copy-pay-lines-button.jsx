"use client";

import { useState, useTransition } from "react";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { copyPayLinesAction } from "../actions/wage-actions";

// A new term (renewal or conversion) starts with no pay lines. HR may copy the ones in force on the previous term's last day, from this term's start.
export function CopyPayLinesButton({ employeeId }) {
  const online = useOnlineStatus();
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  function copy() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await unwrapAction(copyPayLinesAction(employeeId));
        toast.success(`${result.copied} pay ${result.copied === 1 ? "line" : "lines"} copied, ${result.skipped} skipped (head no longer active).`);
      } catch (caught) {
        const message = caught?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't copy the pay lines", message);
      }
    });
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button type="button" size="sm" variant="outline" onClick={copy} disabled={pending || !online}>
        <Copy />
        {pending ? "Copying..." : "Copy from previous term"}
      </Button>
      {error && <FieldError className="text-xs" errors={[{ message: error }]} />}
    </div>
  );
}
