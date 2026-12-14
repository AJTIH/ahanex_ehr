import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { PatientDesk } from "@/features/ip-service/components/patient-desk";
import { ipMedicineService } from "@/features/ip-medicine/services/ipMedicineService";
import { PharmacyBills } from "../components/pharmacy-bills";

export const metadata = { title: "Pharmacy bills — Ahanex" };

const first = (v) => (Array.isArray(v) ? v[0] : v);

export default async function PharmacyBillsPage({ searchParams }) {
  const number = String(first((await searchParams).patient) ?? "").trim();
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.MEDICINE.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.MEDICINE.VIEW")) forbidden();
  const result = number ? await ipMedicineService.pharmacyBillByNumber(actor, number) : null;
  return (
    <PatientDesk title="Pharmacy bills" description="Medicines billed to admitted patients and what was returned. Enter the patient number." number={number} result={result}>
      {result?.found && <PharmacyBills key={result.data.admission.id} data={result.data} />}
    </PatientDesk>
  );
}
