"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { RotateCw } from "lucide-react";
import { toast } from "sonner";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { retryExecutionAction } from "@/features/approval/actions/reassign-actions";

const when = (value) => (value ? new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "—");

function RetryButton({ item }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={pending || !online}
      aria-label={`Run again: request ${item.requestNo}`}
      onClick={() =>
        startTransition(async () => {
          try {
            const result = await unwrapAction(retryExecutionAction(item.id));
            if (result.status === "DONE") toast.success("The action ran.");
            else toast.error(result.error ?? "The action failed again.");
            router.refresh();
          } catch (failure) {
            notifyError("Couldn't run the action", failure?.message ?? "Try again.");
          }
        })
      }
    >
      <RotateCw />
      Run again
    </Button>
  );
}

// Approved documents whose action did not finish (executionService.listFailed().items).
export function ExecutionsTable({ items, canEdit }) {
  if (items.length === 0) return <p className="py-6 text-center text-sm text-muted-foreground">No approved action has failed.</p>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Request</TableHead>
          <TableHead>What went wrong</TableHead>
          <TableHead className="max-md:hidden">Tries</TableHead>
          <TableHead className="max-md:hidden">Last try</TableHead>
          <TableHead className="text-right"><span className="sr-only">Actions</span></TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item) => (
          <TableRow key={item.id}>
            <TableCell>
              <span className="font-medium">{item.kindLabel} · {item.requestNo}</span>
              <span className="block text-xs text-muted-foreground">{item.subjectSummary}</span>
            </TableCell>
            <TableCell className="text-sm text-destructive">{item.lastError}</TableCell>
            <TableCell className="text-sm tabular-nums max-md:hidden">{item.attempts}</TableCell>
            <TableCell className="text-sm max-md:hidden">{when(item.finishedAt)}</TableCell>
            <TableCell className="text-right">{canEdit && <RetryButton item={item} />}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
