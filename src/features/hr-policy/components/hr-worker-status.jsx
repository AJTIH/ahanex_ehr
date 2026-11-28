import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const STATE = {
  running: { label: "running", className: "bg-chart-2/15 text-chart-2" },
  stale: { label: "not running", className: "bg-destructive/15 text-destructive" },
  never: { label: "not running", className: "bg-destructive/15 text-destructive" },
};

const RUN_STATUS = { OK: "finished", PARTIAL: "finished with some failures", FAILED: "failed", RUNNING: "still running" };

const stamp = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : null);

// Plain-words summary of a daily run (counts only, never personal data).
function summaryLine(summary) {
  if (!summary) return null;
  const parts = [
    ["renewalsDone", "renewals done"],
    ["renewalsFailed", "renewals failed"],
    ["renewalsCancelled", "renewals cancelled"],
    ["confirmed", "probations confirmed"],
    ["closed", "terms closed"],
    ["confirmFailed", "probation confirmations failed"],
    ["closeFailed", "trainee closures failed"],
    ["skippedNoEnd", "open-ended trainee/NATS terms"],
  ]
    .filter(([key]) => summary[key] !== undefined)
    .map(([key, label]) => `${summary[key]} ${label}`);
  if (!parts.length) return null;
  const failed = (summary.renewalsFailed ?? 0) + (summary.confirmFailed ?? 0) + (summary.closeFailed ?? 0);
  return failed > 0 ? `${parts.join(", ")} — see the worker log` : parts.join(", ");
}

// status: hrPolicyService.getWorkerStatus() = { state, lastSeenAt, lastRun }.
export function HrWorkerStatus({ status }) {
  const state = STATE[status.state] ?? STATE.never;
  const run = status.lastRun;
  const line = run ? summaryLine(run.summary) : null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          HR worker: <Badge variant="outline" className={`border-transparent ${state.className}`}>{state.label}</Badge>
        </CardTitle>
        <CardDescription>
          {status.state === "never" ? "The worker has never reported in. The automatic actions below do nothing until it is started." : `Last seen ${stamp(status.lastSeenAt)}.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="text-sm">
        {run ? (
          <p>
            Last daily run: {run.runDate}, {RUN_STATUS[run.status] ?? run.status}
            {line ? ` - ${line}.` : "."}
          </p>
        ) : (
          <p className="text-muted-foreground">No daily run yet.</p>
        )}
      </CardContent>
    </Card>
  );
}
