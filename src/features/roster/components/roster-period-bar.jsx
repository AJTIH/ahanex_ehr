"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Copy, Lock, Send } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { publishRosterAction } from "@/features/roster/actions/roster-actions";
import { CopyMonthDialog } from "@/features/roster/components/copy-month-dialog";
import { PublishDialog } from "@/features/roster/components/publish-dialog";
import { STATUS_LABEL, lockText, monthLabel } from "@/features/roster/constants/roster-text";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

// One line above the grid per month the dates touch: its status (Not started / Draft / Published), when it locks, and the actions the
// actor may take on it. Publish needs the publish right (the department head); Copy from previous month needs edit and is offered for a
// whole month only. Both are switched off while there are unsaved edits (they act on what is saved).
export function RosterPeriodBar({ periods, departmentId, departmentName, mode, dirty }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [publishing, setPublishing] = useState(null); // the period being confirmed
  const [busy, setBusy] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);

  const copyPeriod = mode === "month" ? periods.find((p) => p.canEdit) : undefined;

  async function publish() {
    setBusy(true);
    try {
      await unwrapAction(publishRosterAction({ departmentId, month: publishing.month, token: publishing.token }));
      toast.success(`${monthLabel(publishing.month)} published`);
      setPublishing(null);
      router.refresh();
    } catch (error) {
      notifyError("Couldn't publish the roster", error?.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2" aria-label="Roster status">
      {periods.map((period) => (
        <div key={period.month} className="flex flex-wrap items-center gap-2 text-sm" data-month={period.month}>
          <span className="font-medium">{monthLabel(period.month)}</span>
          <Badge variant={period.status === "PUBLISHED" ? "default" : "secondary"}>{STATUS_LABEL[period.status]}</Badge>
          {period.isLocked ? (
            <Badge variant="outline" className="gap-1">
              <Lock className="size-3" /> Locked
            </Badge>
          ) : (
            <span className="text-xs text-muted-foreground">Locks on {lockText(period.lockAt)}</span>
          )}
          {period.canPublish && (
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span>
                    <Button type="button" size="sm" disabled={dirty} onClick={() => setPublishing(period)}>
                      <Send /> Publish
                    </Button>
                  </span>
                </TooltipTrigger>
                {dirty && <TooltipContent>Save or discard your changes first</TooltipContent>}
              </Tooltip>
            </TooltipProvider>
          )}
        </div>
      ))}

      {copyPeriod && (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="ml-auto">
                <Button type="button" size="sm" variant="outline" disabled={dirty} onClick={() => setCopyOpen(true)}>
                  <Copy /> Copy from previous month
                </Button>
              </span>
            </TooltipTrigger>
            {dirty && <TooltipContent>Save or discard first</TooltipContent>}
          </Tooltip>
        </TooltipProvider>
      )}

      {publishing && (
        <PublishDialog
          open
          onOpenChange={(open) => !open && !busy && setPublishing(null)}
          monthText={monthLabel(publishing.month)}
          departmentName={departmentName}
          lockAtText={lockText(publishing.lockAt)}
          busy={busy}
          offline={!online}
          onConfirm={publish}
        />
      )}
      {copyPeriod && copyOpen && (
        <CopyMonthDialog
          open
          onOpenChange={(open) => {
            if (open) return;
            setCopyOpen(false);
            router.refresh();
          }}
          departmentId={departmentId}
          month={copyPeriod.month}
        />
      )}
    </div>
  );
}
