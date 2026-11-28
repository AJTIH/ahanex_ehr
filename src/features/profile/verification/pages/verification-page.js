import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { verificationService } from "@/features/profile/verification/services/verificationService";
import { VerificationTable } from "@/features/profile/verification/components/verification-table";

export const metadata = { title: "Profile verification — Ahanex" };

// Every active employee in the viewer's scope, verified in two levels: HR staff Level 1 (mandatory fields), HR Manager Level 2 (full profile).
export default async function VerificationPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.VERIFY.ACCESS"); // the menu itself
  if (!holdsAnywhere(actor, "HR.VERIFY.VIEW")) forbidden();
  const { rows, days } = await verificationService.list(actor);
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Profile verification</h1>
        <p className="text-sm text-muted-foreground">Each employee is verified in two levels. A level can be verified only when its profile fields are 100% complete.</p>
      </header>
      <VerificationTable rows={rows} days={days} canVerify1={holdsAnywhere(actor, "HR.VERIFY_L1.EDIT")} canVerify2={holdsAnywhere(actor, "HR.VERIFY_L2.EDIT")} />
    </div>
  );
}
