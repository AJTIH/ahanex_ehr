import Link from "next/link";
import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Pager } from "@/components/common/pager";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LABELS } from "@/features/ip-discharge/constants/discharge-constants";
import { ServiceLookup } from "@/features/ip-service/components/service-lookup";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { ipDischargeBillService } from "@/features/ip-discharge-bill/services/ipDischargeBillService";
import { InvestigationBilling } from "@/features/ip-investigation/components/investigation-billing";
import { ipInvestigationService } from "@/features/ip-investigation/services/ipInvestigationService";
import { PharmacyBills } from "@/features/ip-medicine/components/pharmacy-bills";
import { ipMedicineService } from "@/features/ip-medicine/services/ipMedicineService";
import { AdmissionServices } from "@/features/ip-service/components/admission-services";
import { ipServiceService } from "@/features/ip-service/services/ipServiceService";
import { AdmissionSurgeries } from "@/features/ip-surgery/components/admission-surgeries";
import { AdmissionVisits } from "@/features/ip-admission-list/components/admission-visits";
import { VisitSummary } from "@/features/ip-visit/components/visit-summary";
import { ipVisitService } from "@/features/ip-visit/services/ipVisitService";
import { DischargeBillView } from "../components/discharge-bill-view";
import { SectionEditProvider } from "../components/edit-sections";
import { SettleForm } from "../components/settle-form";

export const metadata = { title: "Discharge billing — Ahanex" };

const first = (v) => (Array.isArray(v) ? v[0] : v);
const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

// One section's entry screen loaded for the window; a section the user may not open (or that fails to load) is left out.
async function section(key, label, load) {
  try {
    return { key, label, node: await load() };
  } catch (error) {
    if ([403, 404].includes(error?.status)) return null;
    throw error;
  }
}

// The entry screens of the sections that can still be changed: services, visits, surgeries, investigations and pharmacy. Room rent is finished at the discharge entry.
async function editableSections(actor, patient) {
  const id = patient.admissionId;
  const found = await Promise.all([
    section("service", "Services", async () => <AdmissionServices key={id} givenFirst data={await ipServiceService.forAdmission(actor, id)} />),
    section("visit", "Doctor visits", async () => {
      const visits = await ipVisitService.byNumber(actor, patient.ipNo);
      return (
        <>
          <AdmissionVisits key={id} data={visits} />
          <VisitSummary summary={visits.summary} />
        </>
      );
    }),
    section("surgery", "Surgeries", async () => <AdmissionSurgeries key={id} data={await ipServiceService.surgeries(actor, id)} />),
    section("investigation", "Investigations", async () => <InvestigationBilling key={id} data={await ipInvestigationService.billing(actor, id)} />),
    section("medicine", "Pharmacy", async () => <PharmacyBills key={id} data={await ipMedicineService.pharmacyBill(actor, id)} />),
  ]);
  return found.filter(Boolean);
}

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
  const sections = data?.state === "OPEN" && data.rights.save ? await editableSections(actor, data.patient) : [];
  // With no patient chosen, the discharged patients are listed with their billing, pending or done.
  const list = number ? null : await ipDischargeBillService.list(actor, { tab: first(raw.tab), q: first(raw.q), page: first(raw.page) });
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Discharge billing</h1>
        <p className="text-sm text-muted-foreground">Settle the stay of a patient whose discharge entry is made: the charges by category, then the discount, the deposit, the payment and the final bill in one save.</p>
      </header>
      <ServiceLookup key={number} initial={number} />
      {list && (
        <Card size="sm">
          <CardHeader className="border-b">
            <CardTitle>Discharged patients ({list.total})</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <nav className="flex gap-1" aria-label="Billing status">
                {[["all", "All"], ["pending", "Billing pending"], ["done", "Billing done"]].map(([key, label]) => (
                  <Button key={key} asChild size="sm" variant={list.tab === key ? "default" : "outline"}>
                    <Link href={key === "all" ? "/ip/discharge-billing" : `/ip/discharge-billing?tab=${key}`}>{label}</Link>
                  </Button>
                ))}
              </nav>
              <form role="search" className="flex max-w-xs items-center gap-2">
                {list.tab !== "all" && <input type="hidden" name="tab" value={list.tab} />}
                <Input name="q" defaultValue={list.q ?? ""} placeholder="Name, IP no or UHID" aria-label="Search" />
                <Button type="submit" variant="outline">Search</Button>
              </form>
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Patient</TableHead>
                  <TableHead>IP no</TableHead>
                  <TableHead>Discharged</TableHead>
                  <TableHead>Billing</TableHead>
                  <TableHead>Receipt</TableHead>
                  <TableHead className="w-24" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">No discharged patient matches.</TableCell>
                  </TableRow>
                )}
                {list.rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium">{r.patientName}<span className="block font-mono text-xs font-normal text-muted-foreground">{r.uhid}</span></TableCell>
                    <TableCell className="font-mono">{r.ipNo}</TableCell>
                    <TableCell>{when(r.dischargedAt)}</TableCell>
                    <TableCell><Badge variant="outline" className={`border-transparent ${r.billingStatus === "DONE" ? "bg-chart-2/15 text-chart-2" : "bg-chart-3/20 text-chart-3"}`}>{r.billingStatus === "DONE" ? "Done" : "Pending"}</Badge></TableCell>
                    <TableCell>
                      {r.receiptStatus === "NOT_REQUIRED" ? <span className="text-xs text-muted-foreground">Credit{r.creditStatus === "COLLECTED" ? " - collected" : r.creditStatus === "PENDING" ? " - pending" : ""}</span> : <Badge variant="outline" className={`border-transparent ${r.receiptStatus === "DONE" ? "bg-chart-2/15 text-chart-2" : "bg-chart-3/20 text-chart-3"}`}>{r.receiptStatus === "DONE" ? "Done" : "Pending"}</Badge>}
                    </TableCell>
                    <TableCell className="text-right"><Button asChild size="sm" variant="outline"><Link href={`/ip/discharge-billing?patient=${encodeURIComponent(r.ipNo)}`}>{r.billingStatus === "PENDING" ? "Bill" : "Open"}</Link></Button></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Pager basePath="/ip/discharge-billing" params={{ tab: list.tab === "all" ? undefined : list.tab, q: list.q }} page={list.page} pageSize={list.pageSize} total={list.total} noun="patients" />
          </CardContent>
        </Card>
      )}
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
              {data.entry && <Fact label="Discharge">{LABELS.type[data.entry.type]}</Fact>}
              {data.patient.dischargedAt && <Fact label="Discharged on">{when(data.patient.dischargedAt)}</Fact>}
            </CardContent>
          </Card>
          {data.state === "NO_ENTRY" ? (
            <Card size="sm">
              <CardContent className="flex flex-col gap-1 py-4 text-sm text-muted-foreground">
                <span>Make the discharge entry first. Until then the part bill shows the charges.</span>
                <Link href="/ip/discharges" className="text-primary underline-offset-4 hover:underline">Open the discharge entry</Link>
              </CardContent>
            </Card>
          ) : (
            <>
              <SectionEditProvider sections={sections}>
                {data.state === "OPEN" && data.rights.save && <SettleForm data={data} />}
                <DischargeBillView data={data} />
              </SectionEditProvider>
              {data.state === "OPEN" && !data.rights.save && <p className="text-sm text-muted-foreground">You can see this bill but not save it.</p>}
              {data.state === "BILLED" && <p className="text-sm text-muted-foreground">The bill is made. Collect the receipt on the <Link href={`/ip/receipt-collection?q=${data.patient.ipNo}`} className="text-primary underline-offset-4 hover:underline">IP receipt collection</Link> screen.</p>}
              {data.state === "CLOSED" && <p className="text-sm text-muted-foreground">{data.entry?.creditStatus === "PENDING" ? `A credit of ${data.entry.creditAmount} waits on the IP receipt collection screen.` : "Everything is settled: this bill is read only."}</p>}
            </>
          )}
        </>
      )}
    </div>
  );
}
