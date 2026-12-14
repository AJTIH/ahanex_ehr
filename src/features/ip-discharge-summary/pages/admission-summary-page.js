import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { ipDischargeSummaryService } from "@/features/ip-discharge-summary/services/ipDischargeSummaryService";
import { SummaryEditor } from "../components/summary-editor";

export const metadata = { title: "Discharge summary — Ahanex" };

// The discharge summary of one admission.
export default async function AdmissionSummaryPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.DISCHARGESUM.ACCESS"); // this page
  let data;
  try {
    data = await ipDischargeSummaryService.forAdmission(actor, id); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "ADMISSION_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  return (
    <div className="flex flex-col gap-3">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to the discharge summaries">
          <Link href="/ip/discharge-summary"><ArrowLeft /></Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">
            Discharge summary <span className="font-mono text-lg">{data.admission.ipNo}</span>
          </h1>
          <p className="text-sm text-muted-foreground">{data.admission.patientName} · {data.admission.uhid}</p>
        </div>
      </header>
      <SummaryEditor data={data} />
    </div>
  );
}
