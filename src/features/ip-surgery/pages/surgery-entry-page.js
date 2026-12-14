import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { PatientDesk } from "@/features/ip-service/components/patient-desk";
import { ipServiceService } from "@/features/ip-service/services/ipServiceService";
import { AdmissionSurgeries } from "../components/admission-surgeries";

export const metadata = { title: "Surgery entry — Ahanex" };

const first = (v) => (Array.isArray(v) ? v[0] : v);

export default async function SurgeryEntryPage({ searchParams }) {
  const number = String(first((await searchParams).patient) ?? "").trim();
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.SERVICE.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.SERVICE.VIEW")) forbidden();
  const result = number ? await ipServiceService.surgeriesByNumber(actor, number) : null;
  return (
    <PatientDesk title="Surgery entry" description="Surgeries of admitted patients with their charges. Enter the patient number." number={number} result={result}>
      {result?.found && <AdmissionSurgeries key={result.data.admission.id} data={result.data} />}
    </PatientDesk>
  );
}
