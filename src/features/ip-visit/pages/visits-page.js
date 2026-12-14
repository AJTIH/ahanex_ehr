import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Card, CardContent } from "@/components/ui/card";
import { PatientCard } from "@/features/ip-service/components/patient-card";
import { ServiceLookup } from "@/features/ip-service/components/service-lookup";
import { ipVisitService } from "@/features/ip-visit/services/ipVisitService";
import { PreviousVisits } from "../components/previous-visits";
import { VisitForm } from "../components/visit-form";
import { VisitSummary } from "../components/visit-summary";

export const metadata = { title: "Visit entry — Ahanex" };

const first = (v) => (Array.isArray(v) ? v[0] : v);

export default async function VisitsPage({ searchParams }) {
  const number = String(first((await searchParams).patient) ?? "").trim();
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.VISIT.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.VISIT.VIEW")) forbidden();
  const data = number ? await ipVisitService.byNumber(actor, number) : null;
  // The patient number box sits in the entry card beside the visit date; it stands alone when there is no entry card.
  const entering = Boolean(data?.found && data.rights.add);
  return (
    <div className="flex flex-col gap-3">
      {!data?.found && (
        <header className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Visit entry</h1>
          <p className="text-sm text-muted-foreground">Daily doctor visits and consultation fees of admitted patients. Enter the patient number; each visit is charged to the admission.</p>
        </header>
      )}
      {!entering && <ServiceLookup key={number} initial={number} label="Visit entry" />}
      {data && !data.found && (
        <Card size="sm">
          <CardContent className="py-6 text-center text-sm text-muted-foreground">No admitted patient has the number <span className="font-mono">{number}</span>. Check the IP number or UHID.</CardContent>
        </Card>
      )}
      {data?.found && (
        <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_18rem]">
          {data.card && (
            <aside className="xl:order-last">
              <PatientCard card={data.card} />
            </aside>
          )}
          <div className="flex min-w-0 flex-col gap-3">
            {data.rights.add && <VisitForm key={data.admission.id} lead={<ServiceLookup key={number} initial={number} inline />} admission={data.admission} visitTypes={data.visitTypes} doctors={data.doctors} rights={data.rights} today={data.today} />}
            <PreviousVisits admissionId={data.admission.id} days={data.days} rights={data.rights} />
            <VisitSummary summary={data.summary} />
          </div>
        </div>
      )}
    </div>
  );
}
