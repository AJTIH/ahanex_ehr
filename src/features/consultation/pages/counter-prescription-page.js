import { forbidden, notFound } from "next/navigation";
import { holdsAnywhere, requireUser } from "@/lib/auth";
import { campusNameOf } from "@/lib/print/campus-name";
import { consultationService } from "@/features/consultation/services/consultationService";
import { paths as pharmacyPaths } from "@/features/pharmacy/constants/pharmacy-constants";
import { PrescriptionSheet } from "../components/prescription-sheet";

export const metadata = { title: "Prescription — Ahanex" };

// The prescription for the billing and pharmacy counters (their own Print right, no diagnosis on it). Only for a completed consultation; audited.
export default async function CounterPrescriptionPage({ params, searchParams }) {
  const { visitId } = await params;
  const { from } = await searchParams;
  const actor = await requireUser();
  if (!holdsAnywhere(actor, "BILL.PRINT") && !holdsAnywhere(actor, "PHARM.PRINT")) forbidden();
  let doc;
  let problem = null;
  try {
    doc = await consultationService.prescriptionDocument(actor, visitId, { counter: true });
  } catch (error) {
    if (error?.code === "VISIT_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    if (error?.code === "VALIDATION_ERROR") problem = error.message;
    else throw error;
  }
  if (problem) {
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-3">
        <p role="alert" className="rounded-lg border p-4 text-sm">
          {problem}
        </p>
      </div>
    );
  }
  const back = from === "pharmacy" ? { href: pharmacyPaths.sales, label: "Back to pharmacy sales" } : { href: "/clinic/billing", label: "Back to procedure billing" };
  return <PrescriptionSheet doc={doc} campusName={campusNameOf(actor)} backHref={back.href} backLabel={back.label} />;
}
