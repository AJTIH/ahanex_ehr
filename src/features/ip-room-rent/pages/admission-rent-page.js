import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { roomRentService } from "@/features/ip-room-rent/services/roomRentService";
import { AdmissionRent } from "../components/admission-rent";

export const metadata = { title: "Admission room rent — Ahanex" };

// The room rent of one admission: the lines, the totals, the add-ons and (with the right) the discount and cancel of a line.
export default async function AdmissionRentPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.ROOMRENT.ACCESS"); // this page
  let data;
  try {
    data = await roomRentService.forAdmission(actor, id); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "ADMISSION_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  return (
    <div className="flex flex-col gap-3">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to room rent">
          <Link href="/ip/room-rent">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">
            Room rent <span className="font-mono text-lg">{data.admission.ipNo}</span>
          </h1>
          <p className="text-sm text-muted-foreground">Lines are never edited or deleted: a discount or a cancellation is recorded with its reason, and a period is never charged twice.</p>
        </div>
      </header>
      <AdmissionRent data={data} />
    </div>
  );
}
