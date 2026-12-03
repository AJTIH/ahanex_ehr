import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { ipBillService } from "@/features/ip-bill/services/ipBillService";
import { AdmissionBill } from "../components/admission-bill";

export const metadata = { title: "Admission account — Ahanex" };

// The account of one admission.
export default async function AdmissionBillPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.BILL.ACCESS"); // this page
  let data;
  try {
    data = await ipBillService.forAdmission(actor, id); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "ADMISSION_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  return (
    <div className="flex flex-col gap-3">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to IP billing">
          <Link href="/ip/billing"><ArrowLeft /></Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">
            Account <span className="font-mono text-lg">{data.admission.ipNo}</span>
          </h1>
          <p className="text-sm text-muted-foreground">{data.admission.patientName} · {data.admission.uhid}. A cancelled entry stays on the ledger; nothing is deleted.</p>
        </div>
      </header>
      <AdmissionBill data={data} />
    </div>
  );
}
