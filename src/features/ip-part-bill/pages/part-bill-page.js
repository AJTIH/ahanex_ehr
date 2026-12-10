import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Card, CardContent } from "@/components/ui/card";
import { ServiceLookup } from "@/features/ip-service/components/service-lookup";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { ipPartBillService } from "@/features/ip-part-bill/services/ipPartBillService";
import { PartBillView } from "../components/part-bill-view";
import { UpToDate } from "../components/up-to-date";

export const metadata = { title: "Part bill — Ahanex" };

const first = (v) => (Array.isArray(v) ? v[0] : v);
const dmy = (iso) => iso.split("-").reverse().join("/");

const Fact = ({ label, children }) => (
  <div className="flex flex-col">
    <span className="text-xs text-muted-foreground">{label}</span>
    <span className="font-medium">{children || "—"}</span>
  </div>
);

// The part bill desk. Type the patient number (IP no or UHID) and pick the date: the charges of the stay up to that day, by category, with the advance paid and
// what is still payable. It is worked out on the spot and has no bill number; the advance is taken at the IP advance desk.
export default async function PartBillPage({ searchParams }) {
  const raw = await searchParams;
  const number = String(first(raw.patient) ?? "").trim();
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.PARTBILL.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.PARTBILL.VIEW")) forbidden();
  const data = number ? await ipPartBillService.forPatient(actor, number, raw.upTo) : null;
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Part bill</h1>
        <p className="text-sm text-muted-foreground">What the stay of an admitted patient has cost up to a date, by category, with the advance paid and what is still payable. It has no bill number and takes no money: use it to ask for the next advance.</p>
      </header>
      <ServiceLookup key={number} initial={number} />
      {number && data && !data.found && (
        <Card size="sm">
          <CardContent className="py-6 text-center text-sm text-muted-foreground">No admitted patient has the number <span className="font-mono">{number}</span>. Check the IP number or UHID.</CardContent>
        </Card>
      )}
      {data?.found && (
        <>
          <Card size="sm">
            <CardContent className="flex flex-wrap items-end gap-x-6 gap-y-3 text-sm">
              <Fact label="Patient">{data.patient.patientName}</Fact>
              <Fact label="Age / gender">{ageSexText(data.patient)}</Fact>
              <Fact label="UHID"><span className="font-mono">{data.patient.uhid}</span></Fact>
              <Fact label="IP no."><span className="font-mono">{data.patient.ipNo}</span></Fact>
              <Fact label="Bed">{data.patient.bedLabel}</Fact>
              <Fact label="Consultant">{data.patient.consultantName}</Fact>
              <Fact label="Admitted on">{dmy(data.admittedOn)}</Fact>
              {!data.blockedBy && <UpToDate key={data.upTo} patientNumber={data.patient.ipNo} value={data.upTo} min={data.admittedOn} max={data.today} />}
            </CardContent>
          </Card>
          {data.blockedBy ? (
            <Card size="sm">
              <CardContent className="py-4 text-sm text-muted-foreground">{data.blockedBy}</CardContent>
            </Card>
          ) : (
            <PartBillView data={data} />
          )}
        </>
      )}
    </div>
  );
}
