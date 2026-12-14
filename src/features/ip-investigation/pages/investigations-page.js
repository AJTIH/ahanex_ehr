import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { PatientDesk } from "@/features/ip-service/components/patient-desk";
import { ipInvestigationService } from "@/features/ip-investigation/services/ipInvestigationService";
import { InvestigationBilling } from "../components/investigation-billing";

export const metadata = { title: "Investigation billing — Ahanex" };

const first = (v) => (Array.isArray(v) ? v[0] : v);

export default async function InvestigationBillingPage({ searchParams }) {
  const number = String(first((await searchParams).patient) ?? "").trim();
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.INVEST.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.INVEST.VIEW")) forbidden();
  const result = number ? await ipInvestigationService.billingByNumber(actor, number) : null;
  return (
    <PatientDesk title="Investigation billing" description="Laboratory and radiology tests of admitted patients. Enter the patient number; each test is charged to the admission as it is saved." number={number} result={result}>
      {result?.found && <InvestigationBilling key={result.data.admission.id} data={result.data} />}
    </PatientDesk>
  );
}
