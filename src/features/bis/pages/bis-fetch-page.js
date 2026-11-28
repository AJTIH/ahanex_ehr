import Link from "next/link";
import { ChevronLeft, ChevronRight, Info } from "lucide-react";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { bisFetchService } from "@/features/bis/services/bisFetchService";
import { AutoRefresh } from "../components/auto-refresh";
import { CancelRunButton } from "../components/cancel-run-button";
import { FetchNowDialog } from "../components/fetch-now-dialog";
import { FetchSettingsDialog } from "../components/fetch-settings-dialog";
import { formatCount, formatDuration, formatInstant } from "../components/format";
import { RunLogDialog } from "../components/run-log-dialog";
import { RunStatusBadge } from "../components/run-status-badge";

export const metadata = { title: "BIS data fetch — Ahanex" };

const MODE_LABEL = { incremental: "By date", snapshot: "Full snapshot" };

function Notice({ children }) {
  return (
    <p className="flex items-start gap-2 rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
      <Info className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

export default async function BisFetchPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "BIS.FETCH.ACCESS"); // the menu itself
  await requirePagePermission(actor, "BIS.FETCH.VIEW");
  const { page } = await searchParams;
  const overview = await bisFetchService.getOverview(actor, { page: Number(page) || 1 });

  if (!overview.available) {
    return (
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <BackToSettingsButton />
            <CardTitle>BIS data fetch</CardTitle>
          </div>
        </CardHeader>
        <CardContent>
          <Notice>
            The BIS analytics database is not ready. Run <code className="font-mono">npm run bis:migrate</code> on the server, then reload this page.
          </Notice>
        </CardContent>
      </Card>
    );
  }

  const { datasets, runs, schedule, worker, pagination, canRun, canManage } = overview;
  const enabled = datasets.filter((d) => d.enabled);
  const active = runs.some((r) => r.status === "QUEUED" || r.status === "RUNNING");
  const pages = Math.max(1, Math.ceil(pagination.total / pagination.pageSize));

  return (
    <div className="flex flex-col gap-4">
      <AutoRefresh active={active} />

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <BackToSettingsButton />
            <div>
              <CardTitle>BIS data fetch</CardTitle>
              <CardDescription>Data copied from the Oracle EHR (read-only) into the analytics database.</CardDescription>
            </div>
          </div>
          <CardAction>{canRun && enabled.length > 0 && <FetchNowDialog datasets={enabled} />}</CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
            <div className="flex flex-col gap-0.5 text-sm">
              <span className="font-medium">Nightly fetch: {schedule.enabled ? "On" : "Off"}</span>
              <span className="text-muted-foreground">
                {schedule.enabled
                  ? `Every night at ${schedule.time} (hospital time) — the previous day, plus a ${schedule.recheckDays}-day re-check.`
                  : "Switched off — only manual fetches run."}
              </span>
            </div>
            {canManage && <FetchSettingsDialog schedule={schedule} />}
          </div>

          {worker.online ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <span className="size-2 rounded-full bg-chart-2" aria-hidden="true" />
              Worker running — last seen {formatInstant(worker.lastSeen)}.
            </p>
          ) : (
            <Notice>
              The fetch worker is not running{worker.lastSeen ? ` (last seen ${formatInstant(worker.lastSeen)})` : ""}. Fetches are queued but will not start until it is
              started with <code className="font-mono">npm run bis:worker</code> on the server.
            </Notice>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Datasets</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Dataset</TableHead>
                <TableHead className="max-md:hidden">Type</TableHead>
                <TableHead>Data up to</TableHead>
                <TableHead className="max-sm:hidden">Last fetch</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="max-md:hidden text-right">Rows</TableHead>
                <TableHead className="w-0" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {datasets.map((d) => (
                <TableRow key={d.code}>
                  <TableCell>
                    <div className="font-medium">{d.label}</div>
                    <div className="max-w-xs text-xs whitespace-normal text-muted-foreground">{d.description}</div>
                    {d.lastError && <div className="mt-1 max-w-xs text-xs whitespace-normal text-destructive">{d.lastError}</div>}
                  </TableCell>
                  <TableCell className="max-md:hidden">{MODE_LABEL[d.mode]}</TableCell>
                  <TableCell className="tabular-nums">{d.mode === "snapshot" ? (d.lastSuccessAt ? formatInstant(d.lastSuccessAt) : "—") : (d.dataUpTo ?? "—")}</TableCell>
                  <TableCell className="max-sm:hidden tabular-nums">{formatInstant(d.lastRunAt)}</TableCell>
                  <TableCell>{d.enabled ? <RunStatusBadge status={d.lastStatus} /> : <span className="text-muted-foreground">Off</span>}</TableCell>
                  <TableCell className="max-md:hidden text-right tabular-nums">{formatCount(d.lastRows)}</TableCell>
                  <TableCell>
                    {canRun && d.enabled && <FetchNowDialog datasets={enabled} dataset={d} label="Fetch" variant="outline" />}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Fetch history</CardTitle>
          <CardDescription>Last {pagination.days} days · {formatCount(pagination.total)} run(s)</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>#</TableHead>
                <TableHead>Dataset</TableHead>
                <TableHead className="max-md:hidden">Started by</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="max-lg:hidden">Window</TableHead>
                <TableHead className="max-sm:hidden">Requested</TableHead>
                <TableHead className="max-md:hidden">Took</TableHead>
                <TableHead className="max-md:hidden text-right">Read / loaded</TableHead>
                <TableHead className="w-0" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.length === 0 && (
                <TableRow>
                  <TableCell colSpan={9} className="py-8 text-center text-muted-foreground">
                    No fetches yet. {canRun ? "Use “Fetch now” to run the first one." : ""}
                  </TableCell>
                </TableRow>
              )}
              {runs.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="tabular-nums">{r.id}</TableCell>
                  <TableCell>
                    {r.datasetLabel}
                    {r.error && <div className="max-w-xs truncate text-xs text-destructive" title={r.error}>{r.error}</div>}
                  </TableCell>
                  <TableCell className="max-md:hidden">
                    {r.requestedBy}
                    <span className="text-xs text-muted-foreground"> · {r.trigger === "SCHEDULED" ? "nightly" : "manual"}</span>
                  </TableCell>
                  <TableCell>
                    <RunStatusBadge status={r.status} />
                  </TableCell>
                  <TableCell className="max-lg:hidden text-xs tabular-nums">{r.windowFrom ? `${r.windowFrom} → ${r.windowTo}` : "—"}</TableCell>
                  <TableCell className="max-sm:hidden tabular-nums">{formatInstant(r.requestedAt)}</TableCell>
                  <TableCell className="max-md:hidden tabular-nums">{formatDuration(r.startedAt, r.finishedAt)}</TableCell>
                  <TableCell className="max-md:hidden text-right tabular-nums">
                    {formatCount(r.rowsExtracted)} / {formatCount(r.rowsLoaded)}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-0.5">
                      <RunLogDialog runId={r.id} title={r.datasetLabel} active={r.status === "QUEUED" || r.status === "RUNNING"} />
                      {canRun && r.status === "QUEUED" && <CancelRunButton runId={r.id} />}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          {pages > 1 && (
            <div className="flex items-center justify-between text-sm text-muted-foreground">
              <span>
                Page {pagination.page} of {pages}
              </span>
              <div className="flex gap-2">
                <Button asChild variant="outline" size="icon-sm" disabled={pagination.page <= 1}>
                  <Link href={`/settings/bis-fetch?page=${pagination.page - 1}`} aria-label="Previous page" aria-disabled={pagination.page <= 1}>
                    <ChevronLeft />
                  </Link>
                </Button>
                <Button asChild variant="outline" size="icon-sm" disabled={pagination.page >= pages}>
                  <Link href={`/settings/bis-fetch?page=${pagination.page + 1}`} aria-label="Next page" aria-disabled={pagination.page >= pages}>
                    <ChevronRight />
                  </Link>
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
