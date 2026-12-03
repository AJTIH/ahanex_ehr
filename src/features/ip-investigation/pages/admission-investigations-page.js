import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { ipInvestigationService } from "@/features/ip-investigation/services/ipInvestigationService";
import { AdmissionInvestigations } from "../components/admission-investigations";

export const metadata = { title: "Admission investigations — Ahanex" };

// The investigations of one admission.
export default async function AdmissionInvestigationsPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.INVEST.ACCESS"); // this page
  let data;
  try {
    data = await ipInvestigationService.forAdmission(actor, id); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "ADMISSION_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  return (
    <div className="flex flex-col gap-3">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to investigations">
          <Link href="/ip/investigations"><ArrowLeft /></Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">
            Investigations <span className="font-mono text-lg">{data.admission.ipNo}</span>
          </h1>
          <p className="text-sm text-muted-foreground">A report is approved before the doctor reviews it. A result can be corrected until it is approved; a test already charged is no longer charged once cancelled.</p>
        </div>
      </header>
      <AdmissionInvestigations data={data} />
    </div>
  );
}
