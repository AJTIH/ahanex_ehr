import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { visitService } from "@/features/visit/services/visitService";
import { AppointmentBoard } from "../components/appointment-board";

export const metadata = { title: "Appointments — Ahanex" };

// The front-desk Appointment screen: doctors by speciality with the day's tokens or time slots. A free one opens a window that only holds it
// for a new person (name + mobile) or an existing patient: no registration, no visit. Every read and write goes through the visit service.
export default async function AppointmentPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "VISIT.NEW.ACCESS"); // this page
  if (!holdsAnywhere(actor, "VISIT.ADD")) forbidden();

  const canFindPatients = holdsAnywhere(actor, "PATIENT.VIEW");
  const options = await visitService.formOptions(actor);

  return (
    <div className="flex flex-col gap-2">
      <AppointmentBoard today={options.today} lastDate={options.lastDate} canFindPatients={canFindPatients} canCancel={holdsAnywhere(actor, "VISIT.CANCEL.ADD")} canMove />
    </div>
  );
}
