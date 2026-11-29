import Link from "next/link";
import { forbidden } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { patientService } from "@/features/patient/services/patientService";
import { visitService } from "@/features/visit/services/visitService";
import { PatientForm } from "../components/patient-form";

export const metadata = { title: "Register patient — Ahanex" };

export default async function CreatePatientPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "PATIENT.REGISTER.ACCESS"); // this page
  if (!holdsAnywhere(actor, "PATIENT.ADD")) forbidden();
  // The service checks the right again. Registering always books the first consultation, so the right to book visits is needed too.
  if (!holdsAnywhere(actor, "VISIT.ADD")) forbidden();
  const [options, booking] = await Promise.all([patientService.formOptions(actor), visitService.formOptions(actor)]);

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to patients">
          <Link href="/clinic/patients">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Register patient</h1>
          <p className="text-sm text-muted-foreground">Search first: a returning patient already has a UHID and must not be registered again. Registering also books the first consultation.</p>
        </div>
      </header>

      <PatientForm options={options} booking={booking} canOpenRecord={holdsAnywhere(actor, "PATIENT.RECORD.ACCESS")} />
    </div>
  );
}
