import { forbidden } from "next/navigation";
import { hasPermission, holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Card, CardContent } from "@/components/ui/card";
import { ipServiceService } from "@/features/ip-service/services/ipServiceService";
import { AdmissionServices } from "../components/admission-services";
import { EntryList } from "../components/entry-list";
import { PatientCard } from "../components/patient-card";
import { ServiceLookup } from "../components/service-lookup";
import { ServiceToolbar } from "../components/service-toolbar";

export const metadata = { title: "Service entry — Ahanex" };

const first = (v) => (Array.isArray(v) ? v[0] : v);

// The IP service desk. With no patient number: the entries of the chosen dates (today by default) and the admission list. With a number
// (?patient=): Add service entry for that admission, the lines beside the patient and doctor card.
export default async function ServicesPage({ searchParams }) {
  const raw = await searchParams;
  const number = String(first(raw.patient) ?? "").trim();
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.SERVICE.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.SERVICE.VIEW")) forbidden();
  const found = number ? await ipServiceService.byNumber(actor, number) : null;
  const desk = number ? null : await ipServiceService.entries(actor, { from: first(raw.from), to: first(raw.to), page: first(raw.page) });
  // The patient number box sits in the entry card beside the entry date; it stands alone when there is no entry card.
  const entering = Boolean(found?.found && found.data.rights.perform && found.data.pickers);
  return (
    <div className="flex flex-col gap-3">
      {!number && <h1 className="font-heading text-2xl font-bold tracking-tight">Service entry</h1>}
      {desk && (
        <>
          <ServiceToolbar canAdd={hasPermission(actor, "IP.SERVICE.ADD")} />
          <EntryList list={desk} />
        </>
      )}
      {number && !entering && <ServiceLookup key={number} initial={number} label="Add service entry" />}
      {number && found && !found.found && (
        <Card size="sm">
          <CardContent className="py-6 text-center text-sm text-muted-foreground">No admitted patient has the number <span className="font-mono">{number}</span>. Check the IP number or UHID.</CardContent>
        </Card>
      )}
      {found?.found && (
        <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_18rem]">
          {found.card && (
            <aside className="xl:order-last">
              <PatientCard card={found.card} />
            </aside>
          )}
          <div className="min-w-0">
            <AdmissionServices key={found.data.admission.id} data={found.data} showGiven={false} lead={<ServiceLookup key={number} initial={number} inline />} />
          </div>
        </div>
      )}
    </div>
  );
}
