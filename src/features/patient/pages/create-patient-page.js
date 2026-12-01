import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { patientService } from "@/features/patient/services/patientService";
import { visitService } from "@/features/visit/services/visitService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { listFilters } from "@/features/visit/rules/list-filters";
import { DeskPanel } from "@/features/visit/components/desk-panel";
import { TodayVisitsList } from "@/features/visit/components/today-visits-list";
import { PatientForm } from "../components/patient-form";

export const metadata = { title: "New registration — Ahanex" };

// The registration desk: opens on today's visited patients; "Add new registration" opens the form. Registering also books the first consultation.
// `?appointment=ID` opens the form with that held appointment (a person not registered yet) checked in: the name, mobile number, doctor, session and token
// or time are already filled in.
export default async function CreatePatientPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "PATIENT.REGISTER.ACCESS"); // this page
  if (!holdsAnywhere(actor, "PATIENT.ADD")) forbidden();
  // The service checks the right again. Registering always books the first consultation, so the right to book visits is needed too.
  if (!holdsAnywhere(actor, "VISIT.ADD")) forbidden();
  const params = (await searchParams) ?? {};
  const [options, booking, visits] = await Promise.all([patientService.formOptions(actor), visitService.formOptions(actor), visitService.searchVisits(actor, listFilters(params))]);

  // Only an appointment of a person who is not registered yet; one that has a patient belongs to Revisit.
  const wanted = Number(params.appointment);
  const found = Number.isInteger(wanted) && wanted > 0 ? await visitService.getAppointmentForCheckIn(actor, wanted) : null;
  const checkIn = found && !found.patientId ? found : null;

  return (
    <div className="flex flex-col gap-5">
      <DeskPanel
        key={checkIn?.id ?? "none"}
        mode="registration"
        canCheckIn
        startOpen={Boolean(checkIn)}
        canRevisit={holdsAnywhere(actor, "VISIT.NEW.ACCESS") && holdsAnywhere(actor, "PATIENT.VIEW")}
        list={<TodayVisitsList result={visits} basePath="/clinic/registration" today={todayInClinic()} canOpenRecord={holdsAnywhere(actor, "PATIENT.RECORD.ACCESS")} rights={{ canEditPatient: holdsAnywhere(actor, "PATIENT.UPDATE.ACCESS") && holdsAnywhere(actor, "PATIENT.EDIT"), canCancel: holdsAnywhere(actor, "VISIT.CANCEL.ADD"), canRefund: holdsAnywhere(actor, "VISIT.REFUND.ADD") }} />}
      >
        <PatientForm
          options={options}
          booking={booking}
          checkIn={checkIn}
          canOpenRecord={holdsAnywhere(actor, "PATIENT.RECORD.ACCESS")}
          rights={{ canPhoto: holdsAnywhere(actor, "PATIENT.PHOTO.EDIT"), canAddDocuments: holdsAnywhere(actor, "PATIENT.DOCUMENT.ADD"), canRevealIds: false }}
          viewerName={actor.displayName}
        />
      </DeskPanel>
    </div>
  );
}
