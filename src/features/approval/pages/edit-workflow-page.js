import { forbidden, notFound } from "next/navigation";
import { Ban, CheckCircle2 } from "lucide-react";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { workflowService } from "@/features/approval/services/workflowService";
import { WorkflowManageScreen } from "../components/workflow-manage-screen";

export const metadata = { title: "Manage approval workflow — Ahanex" };

export default async function EditWorkflowPage({ params, searchParams }) {
  const { id } = await params;
  const { version } = await searchParams;
  const actor = await requireUser();
  await requirePagePermission(actor, "APPROVAL_WORKFLOW.ACCESS");
  let workflow;
  try {
    workflow = await workflowService.get(actor, id, { versionNo: version ? Number(version) : null });
  } catch (error) {
    if (error?.code === "APPROVAL_WORKFLOW_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const options = await workflowService.formOptions(actor);
  const canEdit = holdsAnywhere(actor, "APPROVAL_WORKFLOW.EDIT");
  const canPublish = holdsAnywhere(actor, "APPROVAL_WORKFLOW.PUBLISH");
  const StatusIcon = workflow.isActive ? CheckCircle2 : Ban;
  const appliesTo = workflow.scope === "ORGANIZATION" ? "Whole organization" : `${workflow.departments.length} department${workflow.departments.length === 1 ? "" : "s"}`;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <BackButton href="/approval-workflows" label="Back to approval workflows" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="flex flex-wrap items-center gap-2 text-lg font-semibold">
            <span className="truncate">{workflow.name}</span>
            <span className="inline-flex items-center gap-1.5 text-sm font-normal">
              <StatusIcon aria-hidden="true" className={workflow.isActive ? "size-4 text-chart-2" : "size-4 text-muted-foreground"} />
              {workflow.isActive ? "Active" : "Inactive"}
            </span>
          </h1>
          <p className="truncate text-sm text-muted-foreground">
            <span className="font-mono">{workflow.code}</span> · {workflow.kind.label} · {workflow.organizationName} · {appliesTo}
          </p>
        </div>
      </div>
      <WorkflowManageScreen workflow={workflow} options={options} canEdit={canEdit} canPublish={canPublish} />
    </div>
  );
}
