import { forbidden } from "next/navigation";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { Pager } from "@/components/common/pager";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { parsePage } from "@/lib/pagination";
import { executionService } from "@/features/approval/services/executionService";
import { ExecutionsTable } from "../components/executions-table";

export const metadata = { title: "Approval failures — Ahanex" };

export default async function ExecutionsPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "APPROVAL_EXECUTION.ACCESS");
  const params = (await searchParams) ?? {};
  let result;
  try {
    result = await executionService.listFailed(actor, { page: parsePage(params.page), pageSize: 25 });
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackToSettingsButton />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Approval failures</h1>
          <p className="text-sm text-muted-foreground">Documents that were approved but whose action did not finish (for example the term had changed). Run the action again once the cause is fixed.</p>
        </div>
      </header>
      <ExecutionsTable items={result.items} canEdit={holdsAnywhere(actor, "APPROVAL_EXECUTION.EDIT")} />
      <Pager basePath="/approval-executions" params={{}} page={result.page} pageSize={result.pageSize} total={result.total} noun="failures" />
    </div>
  );
}
