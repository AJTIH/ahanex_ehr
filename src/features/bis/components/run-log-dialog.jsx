"use client";

import { useEffect, useState } from "react";
import { ScrollText } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { getBisFetchLogsAction } from "@/features/bis/actions/bis-fetch-actions";
import { formatLogTime } from "@/features/bis/components/format";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

const LEVEL_CLASS = { INFO: "text-muted-foreground", WARN: "text-chart-3", ERROR: "text-destructive" };

// The step-by-step log of one fetch run. Loaded when opened (and refreshed while the run is still active).
export function RunLogDialog({ runId, title, active }) {
  const [open, setOpen] = useState(false);
  const [logs, setLogs] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    async function load() {
      try {
        const rows = await unwrapAction(getBisFetchLogsAction(runId));
        if (!cancelled) setLogs(rows);
      } catch (err) {
        if (!cancelled) setError(err.message);
      }
    }
    load();
    const timer = active ? setInterval(load, 3000) : null;
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, [open, runId, active]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Log of fetch #${runId}`} title="View log">
          <ScrollText />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            Fetch #{runId} — {title}
          </DialogTitle>
          <DialogDescription>What the worker did, step by step (hospital time).</DialogDescription>
        </DialogHeader>
        <div className="max-h-96 overflow-y-auto rounded-md border border-border bg-muted/30 p-3 font-mono text-xs">
          {error && <p className="text-destructive">{error}</p>}
          {!error && logs === null && <p className="text-muted-foreground">Loading…</p>}
          {logs?.length === 0 && <p className="text-muted-foreground">No log lines yet.</p>}
          {logs?.map((line) => (
            <p key={line.id} className="flex gap-3 py-0.5">
              <span className="shrink-0 text-muted-foreground tabular-nums">{formatLogTime(line.time)}</span>
              <span className={`shrink-0 w-11 ${LEVEL_CLASS[line.level]}`}>{line.level}</span>
              <span className="min-w-0 break-words">{line.message}</span>
            </p>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
