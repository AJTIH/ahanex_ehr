import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Card, CardContent } from "@/components/ui/card";
import { ServiceLookup } from "@/features/ip-service/components/service-lookup";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { ipAdvanceService } from "@/features/ip-advance/services/ipAdvanceService";
import { AdvanceForm } from "../components/advance-form";
import { AdvanceList } from "../components/advance-list";

export const metadata = { title: "IP advance — Ahanex" };

const first = (v) => (Array.isArray(v) ? v[0] : v);

const Fact = ({ label, children }) => (
  <div className="flex flex-col">
    <span className="text-xs text-muted-foreground">{label}</span>
    <span className="font-medium">{children || "—"}</span>
  </div>
);

// The IP advance desk. Type the patient number (IP no or UHID): the patient panel, the advance form and the advances taken open on this screen.
export default async function AdvancesPage({ searchParams }) {
  const raw = await searchParams;
  const number = String(first(raw.patient) ?? "").trim();
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.ADVANCE.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.ADVANCE.VIEW")) forbidden();
  const data = number ? await ipAdvanceService.byNumber(actor, number) : null;
  const balance = data?.found ? Number(data.account.balance) : 0;
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">IP advance</h1>
        <p className="text-sm text-muted-foreground">Take the advance for an admitted patient: cash, cheque / DD / bank transfer and card on one receipt. Enter the patient number (IP no or UHID).</p>
      </header>
      <ServiceLookup key={number} initial={number} />
      {number && data && !data.found && (
        <Card size="sm">
          <CardContent className="py-6 text-center text-sm text-muted-foreground">No admitted patient has the number <span className="font-mono">{number}</span>. Check the IP number or UHID; a discharged patient cannot take an advance.</CardContent>
        </Card>
      )}
      {data?.found && (
        <>
          <Card size="sm">
            <CardContent className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <Fact label="Patient">{data.patient.patientName}</Fact>
              <Fact label="Age / gender">{ageSexText(data.patient)}</Fact>
              <Fact label="UHID"><span className="font-mono">{data.patient.uhid}</span></Fact>
              <Fact label="IP no."><span className="font-mono">{data.patient.ipNo}</span></Fact>
              <Fact label="Mobile">{data.patient.mobileNo}</Fact>
              <Fact label="Bed">{data.patient.bedLabel}</Fact>
              <Fact label="Consultant">{data.patient.consultantName}</Fact>
              <Fact label="Address">{data.patient.address}</Fact>
              <Fact label="Advances so far">{formatRupees(data.account.advance)}</Fact>
              <Fact label={balance < 0 ? "Credit with the patient" : "Outstanding on the account"}>{formatRupees(String(Math.abs(balance).toFixed(2)))}</Fact>
            </CardContent>
          </Card>
          {data.canTake ? (
            <AdvanceForm admissionId={data.patient.admissionId} />
          ) : (
            <Card size="sm">
              <CardContent className="py-4 text-sm text-muted-foreground">{data.blockedBy ?? "You can view the advances of this admission but not take one."}</CardContent>
            </Card>
          )}
          <AdvanceList advances={data.advances} rights={data.rights} />
        </>
      )}
    </div>
  );
}
