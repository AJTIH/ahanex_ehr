import Link from "next/link";
import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Card, CardContent } from "@/components/ui/card";
import { LABELS, paths as dischargePaths } from "@/features/ip-discharge/constants/discharge-constants";
import { ServiceLookup } from "@/features/ip-service/components/service-lookup";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { ipDischargeBillService } from "@/features/ip-discharge-bill/services/ipDischargeBillService";
import { DischargeBillView } from "../components/discharge-bill-view";
import { SettleForm } from "../components/settle-form";

export const metadata = { title: "Discharge billing — Ahanex" };

const first = (v) => (Array.isArray(v) ? v[0] : v);
const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

const Fact = ({ label, children }) => (
  <div className="flex flex-col">
    <span className="text-xs text-muted-foreground">{label}</span>
    <span className="font-medium">{children || "—"}</span>
  </div>
);

// The discharge billing desk. Opens once the discharge entry is made: the stay by procedure category, then discount, deposit, payment and the numbered final
// bill in one save. After the patient has left it only shows and reprints the final bills.
export default async function DischargeBillPage({ searchParams }) {
  const raw = await searchParams;
  const number = String(first(raw.patient) ?? "").trim();
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.DISCHARGEBILL.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.DISCHARGEBILL.VIEW")) forbidden();
  const data = number ? await ipDischargeBillService.byNumber(actor, number) : null;
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Discharge billing</h1>
        <p className="text-sm text-muted-foreground">Settle the stay of a patient whose discharge entry is made: the charges by category, then the discount, the deposit, the payment and the final bill in one save.</p>
      </header>
      <ServiceLookup key={number} initial={number} />
      {number && data && !data.found && (
        <Card size="sm">
          <CardContent className="py-6 text-center text-sm text-muted-foreground">No admission has the number <span className="font-mono">{number}</span>. Check the IP number or UHID.</CardContent>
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
              <Fact label="Admitted on">{when(data.patient.admittedAt)}</Fact>
              {data.discharge && <Fact label="Discharge">{LABELS.type[data.discharge.type]} · entry made {when(data.discharge.initiatedAt)}</Fact>}
              {data.patient.dischargedAt && <Fact label="Discharged on">{when(data.patient.dischargedAt)}</Fact>}
            </CardContent>
          </Card>
          {data.state === "NO_ENTRY" ? (
            <Card size="sm">
              <CardContent className="flex flex-col gap-1 py-4 text-sm text-muted-foreground">
                <span>Make the discharge entry first. Until then the part bill shows the charges.</span>
                <Link href={dischargePaths.admission(data.patient.admissionId)} className="text-primary underline-offset-4 hover:underline">Open the discharge entry</Link>
              </CardContent>
            </Card>
          ) : (
            <>
              <DischargeBillView data={data} />
              {data.state === "OPEN" && data.rights.save && <SettleForm data={data} />}
              {data.state === "OPEN" && !data.rights.save && <p className="text-sm text-muted-foreground">You can see this bill but not save it.</p>}
              {data.state === "CLOSED" && <p className="text-sm text-muted-foreground">The patient has been discharged: this bill is read only.</p>}
            </>
          )}
        </>
      )}
    </div>
  );
}
