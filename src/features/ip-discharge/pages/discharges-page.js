import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { ipDischargeService } from "@/features/ip-discharge/services/ipDischargeService";
import { DischargeOverview } from "../components/discharge-overview";

export const metadata = { title: "Discharge — Ahanex" };

// The discharge desk: where each admitted patient's discharge stands.
export default async function DischargesPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.DISCHARGE.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.DISCHARGE.VIEW")) forbidden();
  const data = await ipDischargeService.overview(actor);
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Discharge</h1>
        <p className="text-sm text-muted-foreground">The doctor starts the discharge and approves it clinically; nursing, pharmacy and billing clear it separately. A billing delay never changes the doctor&apos;s decision.</p>
      </header>
      <DischargeOverview {...data} />
    </div>
  );
}
