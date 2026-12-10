import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { DayNav } from "@/components/common/day-nav";
import { ipMedicineService } from "@/features/ip-medicine/services/ipMedicineService";
import { MedicationChart } from "../components/medication-chart";

export const metadata = { title: "Medication chart — Ahanex" };

const isDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime());

// The medication chart of one admission, a day at a time (today first): each medicine's doses and whether they were given. The orders and the
// pharmacy issues stay on the Medicines page; the dose is recorded here or there (the same record).
export default async function MedicationChartPage({ params, searchParams }) {
  const { id } = await params;
  const { date: rawDate } = await searchParams;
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
  const date = isDate(rawDate) ? rawDate : data.today;
  const basePath = `/ip/admissions/${data.admission.id}/medication-chart`;
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-wrap items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to the patient file">
          <Link href={`/ip/inpatients/${data.admission.id}`}>
            <ArrowLeft className="text-primary/70" />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">
            Medication chart <span className="font-mono text-lg">{data.admission.ipNo}</span>
          </h1>
          <p className="text-sm text-muted-foreground">A dose is recorded once; a wrong one is explained in the remarks. Orders and pharmacy issues are on the Medicines page.</p>
        </div>
        <div className="ml-auto">
          <DayNav basePath={basePath} date={date} today={data.today} />
        </div>
      </header>
      <MedicationChart data={data} date={date} />
    </div>
  );
}
