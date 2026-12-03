import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { ipServiceService } from "@/features/ip-service/services/ipServiceService";
import { ServiceOverview } from "../components/service-overview";

export const metadata = { title: "Service entry — Ahanex" };

// The IP service desk: the orders waiting and the admissions with the services charged so far.
export default async function ServicesPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.SERVICE.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.SERVICE.VIEW")) forbidden();
  const data = await ipServiceService.overview(actor);
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Service entry</h1>
        <p className="text-sm text-muted-foreground">Hospital services given to admitted patients: procedures, nursing, physiotherapy, equipment, theatre and others. A doctor orders, the desk enters what was done, and the charge goes to the admission.</p>
      </header>
      <ServiceOverview {...data} />
    </div>
  );
}
