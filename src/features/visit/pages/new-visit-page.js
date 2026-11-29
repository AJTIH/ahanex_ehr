import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { patientService } from "@/features/patient/services/patientService";
import { visitService } from "@/features/visit/services/visitService";
import { NewVisitForm } from "../components/new-visit-form";

export const metadata = { title: "New visit — Ahanex" };

// A new consultation for a patient who is already registered: the same doctor, session, token or time and payment as at registration,
// without the registration fee. The patient is read through the patient service (View right, campus), the booking through the visit service.
export default async function NewVisitPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "VISIT.NEW.ACCESS"); // this page
  if (!holdsAnywhere(actor, "VISIT.ADD")) forbidden();

  let record;
  let options;
  try {
    [record, options] = await Promise.all([patientService.get(actor, id), visitService.formOptions(actor)]);
  } catch (error) {
    if (error?.code === "PATIENT_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { patient } = record;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to the patient">
          <Link href={`/clinic/patients/${patient.id}?tab=visits`}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">New visit</h1>
          <p className="text-sm text-muted-foreground">
            {patient.fullName} · <span className="font-mono">{patient.uhid}</span>
            {patient.isActive ? "" : " · inactive: reactivate the patient before booking"}
          </p>
        </div>
      </header>

      <NewVisitForm patient={{ id: patient.id, uhid: patient.uhid, fullName: patient.fullName }} options={options} />
    </div>
  );
}
