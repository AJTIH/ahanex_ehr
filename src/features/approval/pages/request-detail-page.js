import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/auth";
import { approvalService } from "@/features/approval/services/approvalService";
import { probationService } from "@/features/employee/services/probationService";
import { ProbationExtendCard, ProbationRequestFacts } from "@/features/employee/components/probation-request-panels";
import { ContractRenewalFacts } from "@/features/employee/components/contract-renewal-facts";
import { AttendanceRequestFacts } from "@/features/attendance-request/components/attendance-request-facts";
import { requestFactsService } from "@/features/attendance-request/services/requestFactsService";
import { STAGE_TYPES } from "@/features/approval/constants/stage-types";
import { DecisionPanel } from "../components/decision-panel";
import { RequestTimeline } from "../components/request-timeline";

export const metadata = { title: "Approval request — Ahanex" };

const STATUS = {
  PENDING: { label: "Waiting for approval", className: "border-transparent bg-primary/15 text-primary" },
  APPROVED: { label: "Approved", className: "border-transparent bg-chart-2/15 text-chart-2" },
  REJECTED: { label: "Rejected", className: "border-transparent bg-destructive/15 text-destructive" },
  RETURNED: { label: "Returned for correction", className: "border-transparent bg-chart-4/15 text-chart-4" },
  CANCELLED: { label: "Withdrawn", className: "border-transparent bg-muted text-muted-foreground" },
};

// One request: who it is about, where it stands, and (for the person whose turn it is) the decision buttons. `createRequestDetailPage("/hr/approvals")`
// mounts it inside a module, with the way back going to that module's approvals.
export function createRequestDetailPage(basePath) {
  return async function RequestDetailPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  let request;
  try {
    request = await approvalService.get(actor, id);
  } catch (error) {
    if (error?.code === "APPROVAL_REQUEST_NOT_FOUND" || error?.name === "ZodError") notFound();
    throw error;
  }
  // The person's own pending assignment sits on the ACTIVE stage.
  const activeStage = request.stages.find((s) => s.status === "ACTIVE");
  const myAssignment = activeStage?.assignments.find((a) => a.status === "PENDING" && request.mine.includes(a.id));
  // A probation confirmation shows the probation itself, and lets the approver set the confirmation date (with the approval) or extend instead.
  const probation = request.documentType === "PROBATION_CONFIRMATION" ? await probationService.forApprover(request) : null;
  // A missed-punch or one-hour request shows the day, the time given and the reason, so the approver decides on what was asked.
  const attendanceFacts = await requestFactsService.forApprover(request);
  const canDecide = request.status === "PENDING" && Boolean(myAssignment);
  const canExtend = Boolean(probation) && canDecide && !probation.confirmedOn && STAGE_TYPES[activeStage.stageType].outcomes.includes("RETURNED");
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to approvals">
          <Link href={basePath}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{request.kind.label} · request {request.requestNo}</h1>
          <p className="text-sm text-muted-foreground">{request.subjectSummary}</p>
          <div>
            <Badge variant="outline" className={STATUS[request.status].className}>{STATUS[request.status].label}</Badge>
          </div>
        </div>
      </header>
      {probation && <ProbationRequestFacts probation={probation} />}
      {request.documentType === "CONTRACT_RENEWAL" && <ContractRenewalFacts payload={request.payload} />}
      <AttendanceRequestFacts facts={attendanceFacts} />
      {canDecide && (
        <DecisionPanel
          assignmentId={myAssignment.id}
          stage={{ stageNo: activeStage.stageNo, name: activeStage.name, stageType: activeStage.stageType }}
          dateField={probation ? { name: "confirmedOn", label: "Confirmation date", hint: "The day the employee is confirmed on. The probation ends on the date shown above.", min: probation.startedOn, defaultValue: probation.endsOn } : null}
        />
      )}
      {canExtend && <ProbationExtendCard assignmentId={myAssignment.id} />}
      <RequestTimeline request={request} />
    </div>
  );
  };
}

export default createRequestDetailPage("/approvals");
