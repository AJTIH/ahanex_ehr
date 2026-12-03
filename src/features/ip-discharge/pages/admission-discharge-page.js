import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { ipDischargeService } from "@/features/ip-discharge/services/ipDischargeService";
import { DischargeWorkspace } from "../components/discharge-workspace";

export const metadata = { title: "Discharge — Ahanex" };

// The discharge of one admission.
export default async function AdmissionDischargePage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.DISCHARGE.ACCESS"); // this page
  let data;
  try {
    data = await ipDischargeService.forAdmission(actor, id); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "ADMISSION_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  return (
    <div className="flex flex-col gap-3">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to discharge">
          <Link href="/ip/discharges"><ArrowLeft /></Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">
            Discharge <span className="font-mono text-lg">{data.admission.ipNo}</span>
          </h1>
          <p className="text-sm text-muted-foreground">{data.admission.patientName} · {data.admission.uhid}</p>
        </div>
      </header>
      <DischargeWorkspace data={data} />
    </div>
  );
}
