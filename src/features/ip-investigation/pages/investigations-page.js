import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { ipInvestigationService } from "@/features/ip-investigation/services/ipInvestigationService";
import { InvestigationOverview } from "../components/investigation-overview";

export const metadata = { title: "Investigations — Ahanex" };

// The investigation desk: the tests waiting to be collected, resulted, approved and reviewed.
export default async function InvestigationsPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.INVEST.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.INVEST.VIEW")) forbidden();
  const data = await ipInvestigationService.overview(actor);
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Investigations</h1>
        <p className="text-sm text-muted-foreground">Laboratory, radiology and other tests of admitted patients: ordered by the doctor, collected or done (this is when it is charged), resulted, approved and reviewed.</p>
      </header>
      <InvestigationOverview {...data} />
    </div>
  );
}
