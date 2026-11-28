import { forbidden } from "next/navigation";
import { Workflow } from "lucide-react";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { listDocumentKinds } from "@/features/approval/constants/document-kinds";
import { workflowService } from "@/features/approval/services/workflowService";
import { WorkflowCreateForm, WorkflowGuide } from "../components/workflow-create-form";

export const metadata = { title: "Add approval workflow — Ahanex" };

export default async function CreateWorkflowPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "APPROVAL_WORKFLOW.ACCESS");
  if (!holdsAnywhere(actor, "APPROVAL_WORKFLOW.ADD")) forbidden();
  const options = await workflowService.formOptions(actor);
  const kinds = listDocumentKinds().map((k) => ({ code: k.code, label: k.label }));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-2">
        <BackButton href="/approval-workflows" label="Back to approval workflows" />
        <div className="flex flex-col gap-1">
          <h1 className="flex items-center gap-2 text-lg font-semibold">
            <Workflow aria-hidden="true" className="size-4 text-muted-foreground" />
            Add approval workflow
          </h1>
          <p className="text-sm text-muted-foreground">Say which document it approves, and for whom. You add the stages next, in a draft.</p>
        </div>
      </div>

      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <WorkflowCreateForm options={options} kinds={kinds} />
        <WorkflowGuide />
      </div>
    </div>
  );
}
