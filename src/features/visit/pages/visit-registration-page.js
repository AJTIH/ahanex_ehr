import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { visitService } from "@/features/visit/services/visitService";
import { DeskPanel } from "../components/desk-panel";
import { TodayVisitsList } from "../components/today-visits-list";
import { VisitRegistration } from "../components/visit-registration";

export const metadata = { title: "Visit registration — Ahanex" };

// The front-desk page for a visit of a patient who is already registered. It opens on today's visited patients; "Revisit" opens the
// lookup (UHID) and the booking form.
export default async function VisitRegistrationPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "VISIT.NEW.ACCESS"); // this page
  if (!holdsAnywhere(actor, "VISIT.ADD") || !holdsAnywhere(actor, "PATIENT.VIEW")) forbidden();
  const [options, visits] = await Promise.all([visitService.formOptions(actor), visitService.listToday(actor)]);

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Visit registration</h1>
        <p className="text-sm text-muted-foreground">Today&apos;s visited patients. Choose Revisit to find a patient by UHID and book another visit.</p>
      </header>
      <DeskPanel
        mode="visit"
        canRegister={holdsAnywhere(actor, "PATIENT.ADD") && holdsAnywhere(actor, "PATIENT.REGISTER.ACCESS")}
        list={<TodayVisitsList visits={visits} canOpenRecord={holdsAnywhere(actor, "PATIENT.RECORD.ACCESS")} />}
      >
        <VisitRegistration options={options} />
      </DeskPanel>
    </div>
  );
}
