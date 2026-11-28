import { forbidden } from "next/navigation";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { leaveCreditPolicyService } from "@/features/leave-balance/services/leaveCreditPolicyService";
import { LeaveCreditPolicyForm } from "../components/leave-credit-policy-form";

export const metadata = { title: "Leave credit policy — Ahanex" };

export default async function LeaveCreditPolicyPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.POLICY.ACCESS");
  let policy;
  let locked;
  try {
    [policy, { locked }] = await Promise.all([leaveCreditPolicyService.get(actor), leaveCreditPolicyService.getLockState(actor)]);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canEdit = holdsAnywhere(actor, "HR.POLICY.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackButton href="/settings/hrm" label="Back to HRM settings" />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Leave credit policy</h1>
          <p className="text-sm text-muted-foreground">How leave lapses, what happens when an employee&apos;s category changes, and when the first credit is given. Each choice is explained with an example.</p>
        </div>
      </header>
      <LeaveCreditPolicyForm policy={policy} readOnly={!canEdit} locked={locked} />
    </div>
  );
}
