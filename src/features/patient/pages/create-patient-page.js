import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { patientService } from "@/features/patient/services/patientService";
import { visitService } from "@/features/visit/services/visitService";
import { DeskPanel } from "@/features/visit/components/desk-panel";
import { TodayVisitsList } from "@/features/visit/components/today-visits-list";
import { PatientForm } from "../components/patient-form";

export const metadata = { title: "New registration — Ahanex" };

// The registration desk: opens on today's visited patients; "Add new registration" opens the form. Registering also books the first consultation.
export default async function CreatePatientPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "PATIENT.REGISTER.ACCESS"); // this page
  if (!holdsAnywhere(actor, "PATIENT.ADD")) forbidden();
  // The service checks the right again. Registering always books the first consultation, so the right to book visits is needed too.
  if (!holdsAnywhere(actor, "VISIT.ADD")) forbidden();
  const [options, booking, visits] = await Promise.all([patientService.formOptions(actor), visitService.formOptions(actor), visitService.listToday(actor)]);

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">New registration</h1>
        <p className="text-sm text-muted-foreground">Today&apos;s visited patients. Add a new registration when the patient has no UHID yet: search first, a returning patient must not be registered again.</p>
      </header>

      <DeskPanel
        mode="registration"
        canRevisit={holdsAnywhere(actor, "VISIT.NEW.ACCESS") && holdsAnywhere(actor, "PATIENT.VIEW")}
        list={<TodayVisitsList visits={visits} canOpenRecord={holdsAnywhere(actor, "PATIENT.RECORD.ACCESS")} />}
      >
        <PatientForm options={options} booking={booking} canOpenRecord={holdsAnywhere(actor, "PATIENT.RECORD.ACCESS")} />
      </DeskPanel>
    </div>
  );
}
