import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Card, CardContent } from "@/components/ui/card";
import { ServiceLookup } from "@/features/ip-service/components/service-lookup";
import { ipVisitService } from "@/features/ip-visit/services/ipVisitService";
import { PreviousVisits } from "../components/previous-visits";
import { VisitForm } from "../components/visit-form";
import { VisitSummary } from "../components/visit-summary";

export const metadata = { title: "Visit entry — Ahanex" };

const first = (v) => (Array.isArray(v) ? v[0] : v);
const day = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" }).format(new Date(iso));

export default async function VisitsPage({ searchParams }) {
  const number = String(first((await searchParams).patient) ?? "").trim();
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.VISIT.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.VISIT.VIEW")) forbidden();
  const data = number ? await ipVisitService.byNumber(actor, number) : null;
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Visit entry</h1>
        <p className="text-sm text-muted-foreground">Daily doctor visits and consultation fees of admitted patients. Enter the patient number; each visit is charged to the admission.</p>
      </header>
      <ServiceLookup key={number} initial={number} />
      {data && !data.found && (
        <Card size="sm">
          <CardContent className="py-6 text-center text-sm text-muted-foreground">No admitted patient has the number <span className="font-mono">{number}</span>. Check the IP number or UHID.</CardContent>
        </Card>
      )}
      {data?.found && (
        <>
          <Card size="sm">
            <CardContent className="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-sm">
              <span className="text-base font-medium">{data.patient.patientName}</span>
              <span className="font-mono text-muted-foreground">{data.patient.ipNo}</span>
              <span className="font-mono text-muted-foreground">{data.patient.uhid}</span>
              {data.patient.bedLabel && <span>{data.patient.bedLabel}</span>}
              <span className="text-muted-foreground">Consultant {data.patient.consultantName}</span>
              <span className="text-muted-foreground">Admitted {day(data.admission.admittedAt)}</span>
            </CardContent>
          </Card>
          {data.rights.add && <VisitForm key={data.admission.id} admission={data.admission} visitTypes={data.visitTypes} doctors={data.doctors} fees={data.fees} rights={data.rights} today={data.today} />}
          <PreviousVisits admissionId={data.admission.id} days={data.days} rights={data.rights} />
          <VisitSummary summary={data.summary} />
        </>
      )}
    </div>
  );
}
