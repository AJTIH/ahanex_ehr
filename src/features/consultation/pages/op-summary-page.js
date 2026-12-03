import { forbidden, notFound } from "next/navigation";
import { holdsAnywhere, requireUser } from "@/lib/auth";
import { campusNameOf } from "@/lib/print/campus-name";
import { consultationService } from "@/features/consultation/services/consultationService";
import { OpSummarySheet } from "../components/op-summary-sheet";
import { paths } from "../constants/consultation-constants";

export const metadata = { title: "OP treatment summary — Ahanex" };

// The OP treatment summary of one visit, on screen and as a printed copy. Only for a completed consultation; opening it is audited by the service.
export default async function OpSummaryPage({ params, searchParams }) {
  const { visitId } = await params;
  const { from } = await searchParams;
  const actor = await requireUser();
  if (!holdsAnywhere(actor, "OPD.SUMMARY.VIEW")) forbidden();
  let doc;
  let problem = null;
  try {
    doc = await consultationService.opSummary(actor, visitId);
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
  const back = from === "patient" ? { href: `/clinic/patients/${doc.patient.id}?tab=visits`, label: "Back to the patient" } : { href: paths.record(doc.visit.id), label: "Back to the consultation" };
  return <OpSummarySheet doc={doc} campusName={campusNameOf(actor)} backHref={back.href} backLabel={back.label} />;
}
