import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { STAGE_TYPES } from "@/features/approval/constants/stage-types";

const STAGE_STATUS = {
  WAITING: { label: "Waiting its turn", className: "border-transparent bg-muted text-muted-foreground" },
  ACTIVE: { label: "In progress", className: "border-transparent bg-primary/15 text-primary" },
  DONE: { label: "Done", className: "border-transparent bg-chart-2/15 text-chart-2" },
  HELD: { label: "Needs an approver", className: "border-transparent bg-destructive/15 text-destructive" },
  SKIPPED: { label: "Skipped", className: "border-transparent bg-muted text-muted-foreground" },
};
const ASSIGNMENT = { PENDING: "waiting", DECIDED: "decided", CANCELLED: "not needed" };
const OUTCOME = { SUBMITTED: "Sent for approval", APPROVED: "Approved", REJECTED: "Rejected", RETURNED: "Returned", REVIEWED: "Reviewed", ACKNOWLEDGED: "Acknowledged", ASSIGNED: "Approver named", CANCELLED: "Withdrawn" };
const when = (value) => (value ? new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "—");

// The stages of a request and who is on each, then the history. `request` = approvalService.get().
export function RequestTimeline({ request }) {
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Stages</CardTitle>
          <CardDescription>The stages this request follows, in order.</CardDescription>
        </CardHeader>
        <CardContent>
          <ol className="flex flex-col gap-3">
            {request.stages.map((stage) => (
              <li key={stage.stageNo} className="rounded-md border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{stage.stageNo}. {stage.name}</span>
                  <Badge variant="outline">{STAGE_TYPES[stage.stageType].label}</Badge>
                  <Badge variant="outline" className={STAGE_STATUS[stage.status].className}>{STAGE_STATUS[stage.status].label}</Badge>
                  {stage.dueAt && stage.status === "ACTIVE" && <span className="text-xs text-muted-foreground">due {when(stage.dueAt)}</span>}
                </div>
                {stage.status === "HELD" && stage.heldReason && <p className="mt-1 text-sm text-destructive">{stage.heldReason}</p>}
                {stage.status === "SKIPPED" && stage.heldReason && <p className="mt-1 text-sm text-muted-foreground">{stage.heldReason}</p>}
                {stage.assignments.length > 0 && (
                  <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                    {stage.assignments.map((a) => (
                      <li key={a.id}>
                        {a.userName} <span className="text-xs text-muted-foreground">({ASSIGNMENT[a.status]})</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>History</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="flex flex-col gap-2">
            {request.actions.map((a) => (
              <li key={a.id} className="text-sm">
                <span className="font-medium">{OUTCOME[a.outcome]}</span> by {a.actorName}
                {a.stageNo ? ` at stage ${a.stageNo}` : ""} <span className="text-xs text-muted-foreground">· {when(a.actedAt)}</span>
                {a.comment && <p className="mt-0.5 border-l-2 pl-2 text-muted-foreground">{a.comment}</p>}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
