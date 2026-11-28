import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { hrPolicyService } from "@/features/hr-policy/services/hrPolicyService";
import { HrWorkerStatus } from "../components/hr-worker-status";
import { HrPolicyForm } from "../components/hr-policy-form";

export const metadata = { title: "HR policy settings — Ahanex" };

export default async function HrPolicyPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.POLICY.ACCESS");
  const policy = await hrPolicyService.get(actor);
  const workerStatus = await hrPolicyService.getWorkerStatus(actor);
  const canEdit = holdsAnywhere(actor, "HR.POLICY.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackButton href="/settings/hrm" label="Back to HRM settings" />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">HR policy settings</h1>
          <p className="text-sm text-muted-foreground">The numbers behind re-engagement, probation and renewals.</p>
        </div>
      </header>
      <HrWorkerStatus status={workerStatus} />
      <HrPolicyForm policy={policy} readOnly={!canEdit} />
    </div>
  );
}
