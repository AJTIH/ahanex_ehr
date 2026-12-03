import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { ipMedicineService } from "@/features/ip-medicine/services/ipMedicineService";
import { AdmissionMedicines } from "../components/admission-medicines";

export const metadata = { title: "Admission medicines — Ahanex" };

// The medicines of one admission: orders, the medication chart and what the pharmacy issued.
export default async function AdmissionMedicinesPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.MEDICINE.ACCESS"); // this page
  let data;
  try {
    data = await ipMedicineService.forAdmission(actor, id); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "ADMISSION_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  return (
    <div className="flex flex-col gap-3">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to medicine usage">
          <Link href="/ip/medicines">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">
            Medicines <span className="font-mono text-lg">{data.admission.ipNo}</span>
          </h1>
          <p className="text-sm text-muted-foreground">An order is not an issue and an issue is not a dose given: each is recorded on its own. A dose is recorded once; a wrong one is explained in the remarks.</p>
        </div>
      </header>
      <AdmissionMedicines data={data} />
    </div>
  );
}
