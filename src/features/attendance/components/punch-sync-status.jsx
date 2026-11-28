import { AlertTriangle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { istText } from "@/features/attendance/constants/attendance-text";

// The status cards of the Punch sync page. `status` is punchSyncService.getStatus(): it holds no credential and this component never asks for one;
// the source card says only "Configured" or "Not configured". Times are shown in India time.
function Tile({ title, value, hint, tone }) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription>{title}</CardDescription>
        <CardTitle className={`text-xl tabular-nums ${tone ?? ""}`}>{value}</CardTitle>
      </CardHeader>
      {hint && <CardContent className="text-xs text-muted-foreground">{hint}</CardContent>}
    </Card>
  );
}

export function PunchSyncStatus({ status }) {
  const { state, configured, workerAlive, stale, stats } = status;
  const problem = !configured
    ? "The ZK database is not configured. Set the ZK_DB values in .env on the server, then restart the worker."
    : state.enabled && !workerAlive
      ? "The punch worker is not running. Start it with npm run punch:worker; no punches are being copied."
      : stale
        ? "No poll has finished successfully for a while. Check the runs below and the worker's log."
        : null;

  return (
    <section aria-label="Punch sync status" className="flex flex-col gap-3">
      {problem && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
          <span>{problem}</span>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Tile
          title="Punch worker"
          value={
            <Badge variant={workerAlive ? "default" : "secondary"} className="text-sm">
              {workerAlive ? "Running" : "Not running"}
            </Badge>
          }
          hint={state.heartbeatAt ? `Last heartbeat ${istText(state.heartbeatAt)}` : "No heartbeat yet"}
        />
        <Tile
          title="ZK database"
          value={
            <Badge variant={configured ? "default" : "destructive"} className="text-sm">
              {configured ? "Configured" : "Not configured"}
            </Badge>
          }
          hint={state.enabled ? "Copying is switched on" : "Copying is switched off"}
        />
        <Tile title="Last punch received" value={istText(state.lastPunchAt)} hint={state.lastSourceId === null ? "Nothing imported yet" : `Up to ZK row ${state.lastSourceId}`} />
        <Tile title="Punches today" value={stats.punchesToday.toLocaleString("en-IN")} hint="Counted by India date" />
        <Tile title="Unmatched" value={stats.unmatched.toLocaleString("en-IN")} hint="The code is not an Emp No (yet). They match when the employee is added." tone={stats.unmatched > 0 ? "text-warning" : ""} />
        <Tile title="Bad device clock" value={stats.badTime.toLocaleString("en-IN")} hint="Before 2020 or more than a day ahead. Kept, never used." tone={stats.badTime > 0 ? "text-warning" : ""} />
      </div>
    </section>
  );
}
