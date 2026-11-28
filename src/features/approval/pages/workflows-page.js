import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { listDocumentKinds } from "@/features/approval/constants/document-kinds";
import { workflowService } from "@/features/approval/services/workflowService";
import { approvalService } from "@/features/approval/services/approvalService";
import { ApprovalSettingCard, WorkflowSummary, WorkflowsHeaderActions, WorkflowsTable } from "../components/workflows-overview";

export const metadata = { title: "Approval workflows — Ahanex" };

export default async function WorkflowsPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "APPROVAL_WORKFLOW.ACCESS");
  let result;
  let switches;
  try {
    [result, switches] = await Promise.all([workflowService.list(actor, { pageSize: 200 }), approvalService.approvalSwitches(actor)]);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const kinds = listDocumentKinds();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackToSettingsButton />
          <div className="flex flex-col gap-1">
            <h1 className="text-lg font-semibold">Approval workflows</h1>
            <p className="text-sm text-muted-foreground">Who approves each kind of document, in which steps. Every change is a new version.</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <WorkflowsHeaderActions items={result.items} kinds={kinds} />
          {holdsAnywhere(actor, "APPROVAL_WORKFLOW.ADD") && (
            <Button asChild size="sm" className="print:hidden">
              <Link href="/approval-workflows/new">
                <Plus />
                Add workflow
              </Link>
            </Button>
          )}
        </div>
      </div>

      <WorkflowSummary items={result.items} />

      <ApprovalSettingCard switches={switches} canEdit={holdsAnywhere(actor, "APPROVAL_WORKFLOW.EDIT")} />

      <Card>
        <CardContent>
          <WorkflowsTable items={result.items} kinds={kinds} canEdit={holdsAnywhere(actor, "APPROVAL_WORKFLOW.EDIT")} />
        </CardContent>
      </Card>
    </div>
  );
}
