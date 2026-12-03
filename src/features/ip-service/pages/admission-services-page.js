import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { ipServiceService } from "@/features/ip-service/services/ipServiceService";
import { AdmissionServices } from "../components/admission-services";

export const metadata = { title: "Admission services — Ahanex" };

// The services of one admission: orders, entries, totals. `?order=<id>` opens the "Enter service" form for that order.
export default async function AdmissionServicesPage({ params, searchParams }) {
  const { id } = await params;
  const { order } = await searchParams;
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.SERVICE.ACCESS"); // this page
  let data;
  try {
    data = await ipServiceService.forAdmission(actor, id); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "ADMISSION_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  return (
    <div className="flex flex-col gap-3">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to service entry">
          <Link href="/ip/services">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">
            Services <span className="font-mono text-lg">{data.admission.ipNo}</span>
          </h1>
          <p className="text-sm text-muted-foreground">Lines are never edited or deleted: a discount or a cancellation is recorded with its reason. The lines that stand are the services charged to the admission.</p>
        </div>
      </header>
      <AdmissionServices data={data} initialOrderId={Number(order) > 0 ? Number(order) : null} />
    </div>
  );
}
