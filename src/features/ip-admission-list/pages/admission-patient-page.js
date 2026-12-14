import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { hasPermission, holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ipAdmissionListService } from "@/features/ip-admission-list/services/ipAdmissionListService";
import { ipBillService } from "@/features/ip-bill/services/ipBillService";
import { ipInvestigationService } from "@/features/ip-investigation/services/ipInvestigationService";
import { ipMedicineService } from "@/features/ip-medicine/services/ipMedicineService";
import { InvestigationBilling } from "@/features/ip-investigation/components/investigation-billing";
import { PharmacyBills } from "@/features/ip-medicine/components/pharmacy-bills";
import { AdmissionRent } from "@/features/ip-room-rent/components/admission-rent";
import { roomRentService } from "@/features/ip-room-rent/services/roomRentService";
import { AdmissionServices } from "@/features/ip-service/components/admission-services";
import { ipServiceService } from "@/features/ip-service/services/ipServiceService";
import { AdmissionSurgeries } from "@/features/ip-surgery/components/admission-surgeries";
import { VisitSummary } from "@/features/ip-visit/components/visit-summary";
import { ipVisitService } from "@/features/ip-visit/services/ipVisitService";
import { AccountSummary } from "../components/account-summary";
import { AdmissionVisits } from "../components/admission-visits";
import { PatientHeader } from "../components/patient-header";
import { TABS, paths } from "../constants/admission-list-constants";

export const metadata = { title: "Admission — Ahanex" };

const first = (v) => (Array.isArray(v) ? v[0] : v);

// The chosen item only is read. Each service checks its own view right and the campus.
async function renderTab(tab, actor, patient) {
  const id = patient.admissionId;
  if (tab === "service") return <AdmissionServices key={id} givenFirst data={await ipServiceService.forAdmission(actor, id)} />;
  if (tab === "visit") {
    const data = await ipVisitService.byNumber(actor, patient.ipNo);
    if (!data.found) notFound();
    return (
      <>
        <AdmissionVisits key={id} data={data} />
        <VisitSummary summary={data.summary} />
      </>
    );
  }
  if (tab === "investigation") return <InvestigationBilling key={id} data={await ipInvestigationService.billing(actor, id)} />;
  if (tab === "medicine") return <PharmacyBills key={id} data={await ipMedicineService.pharmacyBill(actor, id)} />;
  if (tab === "rent") {
    const data = await roomRentService.forAdmission(actor, id);
    // Calculating and editing a rate are allowed here; a discount or a cancellation stays on the Room rent screen.
    return <AdmissionRent calculateOnTop data={{ ...data, rights: { generate: data.rights.generate, discount: false, cancel: false, editRate: data.rights.editRate } }} />;
  }
  return <AdmissionSurgeries data={await ipServiceService.surgeries(actor, id)} />;
}

// One admitted patient: the patient across the top, the items on the left, the chosen item (?tab=) on the right.
export default async function AdmissionPatientPage({ params, searchParams }) {
  const { id } = await params;
  const asked = first((await searchParams).tab);
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.SERVICE.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.SERVICE.VIEW")) forbidden();
  let patient;
  try {
    patient = await ipAdmissionListService.patient(actor, id);
  } catch (error) {
    if (error?.status === 404) notFound();
    throw error;
  }
  const tab = patient.tabs.includes(asked) ? asked : patient.tabs[0];
  const content = await renderTab(tab, actor, patient);
  // Money is shown only to those who may view the IP bill.
  const summary = hasPermission(actor, "IP.BILL.VIEW") ? await ipBillService.summary(actor, patient.admissionId) : null;
  // On a wide screen the page fills the window: the header and the left cards stay, and each column scrolls on its own.
  return (
    <div className="flex flex-col gap-3 xl:h-full xl:min-h-0">
      <PatientHeader patient={patient} />
      <div className="grid items-start gap-3 xl:min-h-0 xl:flex-1 xl:grid-cols-[15rem_minmax(0,1fr)] xl:grid-rows-[minmax(0,1fr)] xl:items-stretch">
        <aside className="no-scrollbar flex flex-col gap-3 xl:min-h-0 xl:overflow-y-auto xl:p-px xl:*:shrink-0">
          <Card size="sm">
            <CardContent>
              <nav aria-label="Admission items" className="flex flex-wrap gap-1 xl:flex-col">
                {TABS.filter((t) => patient.tabs.includes(t.key)).map((t) => (
                  <Button key={t.key} asChild variant={t.key === tab ? "default" : "ghost"} className="justify-start">
                    <Link href={paths.patient(patient.admissionId, t.key)} aria-current={t.key === tab ? "page" : undefined}>
                      <t.icon /> {t.label}
                    </Link>
                  </Button>
                ))}
              </nav>
            </CardContent>
          </Card>
          {summary && <AccountSummary summary={summary} />}
        </aside>
        <div className="no-scrollbar flex min-w-0 flex-col gap-3 xl:min-h-0 xl:overflow-y-auto xl:p-px xl:*:shrink-0">{content}</div>
      </div>
    </div>
  );
}
