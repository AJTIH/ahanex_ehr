import { forbidden, notFound } from "next/navigation";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { campusNameOf } from "@/lib/print/campus-name";
import { consultationService } from "@/features/consultation/services/consultationService";
import { PrescriptionSheet } from "../components/prescription-sheet";
import { paths } from "../constants/consultation-constants";

export const metadata = { title: "Prescription — Ahanex" };

// The prescription handed to the patient, on screen and as a printed copy. Only for a completed consultation; opening it is audited.
export default async function PrescriptionPage({ params }) {
  const { visitId } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "OPD.QUEUE.ACCESS"); // this page
  let doc;
  let problem = null;
  try {
    doc = await consultationService.prescriptionDocument(actor, visitId); // View right and campus checked in the service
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
  return <PrescriptionSheet doc={doc} campusName={campusNameOf(actor)} backHref={paths.record(doc.visit.id)} backLabel="Back to the consultation" />;
}
