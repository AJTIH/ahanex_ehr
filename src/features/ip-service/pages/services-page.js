import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Card, CardContent } from "@/components/ui/card";
import { ipServiceService } from "@/features/ip-service/services/ipServiceService";
import { AdmissionServices } from "../components/admission-services";
import { ServiceLookup } from "../components/service-lookup";
import { ServiceOverview } from "../components/service-overview";

export const metadata = { title: "Service entry — Ahanex" };

const first = (v) => (Array.isArray(v) ? v[0] : v);

// The IP service desk. Type the patient number (IP no or UHID) and the services of that admission open on this screen: orders, entries, "Enter service".
// With no number typed, the desk shows the orders waiting and the admissions with the services charged so far.
export default async function ServicesPage({ searchParams }) {
  const raw = await searchParams;
  const number = String(first(raw.patient) ?? "").trim();
  const order = Number(first(raw.order));
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.SERVICE.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.SERVICE.VIEW")) forbidden();
  const found = number ? await ipServiceService.byNumber(actor, number) : null;
  const overview = number ? null : await ipServiceService.overview(actor);
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Service entry</h1>
        <p className="text-sm text-muted-foreground">Hospital services given to admitted patients: procedures, nursing, physiotherapy, equipment, theatre and others. Enter the patient number; a doctor orders, the desk enters what was done, and the charge goes to the admission.</p>
      </header>
      <ServiceLookup key={number} initial={number} />
      {number && found && !found.found && (
        <Card size="sm">
          <CardContent className="py-6 text-center text-sm text-muted-foreground">No admitted patient has the number <span className="font-mono">{number}</span>. Check the IP number or UHID.</CardContent>
        </Card>
      )}
      {found?.found && (
        <>
          <Card size="sm">
            <CardContent className="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-sm">
              <span className="text-base font-medium">{found.patient.name}</span>
              <span className="font-mono text-muted-foreground">{found.patient.ipNo}</span>
              <span className="font-mono text-muted-foreground">{found.patient.uhid}</span>
            </CardContent>
          </Card>
          <AdmissionServices data={found.data} initialOrderId={order > 0 ? order : null} />
        </>
      )}
      {overview && <ServiceOverview {...overview} />}
    </div>
  );
}
