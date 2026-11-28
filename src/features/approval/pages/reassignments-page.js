import { forbidden } from "next/navigation";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { Pager } from "@/components/common/pager";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { parsePage } from "@/lib/pagination";
import { reassignService } from "@/features/approval/services/reassignService";
import { ReassignTable } from "../components/reassign-dialog";

export const metadata = { title: "Approvals needing an approver — Ahanex" };

export default async function ReassignmentsPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "APPROVAL_REASSIGN.ACCESS");
  const params = (await searchParams) ?? {};
  let result;
  try {
    result = await reassignService.listHeld(actor, { page: parsePage(params.page), pageSize: 25 });
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackToSettingsButton />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Approvals needing an approver</h1>
          <p className="text-sm text-muted-foreground">Requests held because the next stage found nobody to decide it. Name the approver to open the stage.</p>
        </div>
      </header>
      <ReassignTable result={result} canEdit={holdsAnywhere(actor, "APPROVAL_REASSIGN.EDIT")} />
      <Pager basePath="/approval-reassignments" params={{}} page={result.page} pageSize={result.pageSize} total={result.total} noun="held stages" />
    </div>
  );
}
