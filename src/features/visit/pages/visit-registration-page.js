import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { patientService } from "@/features/patient/services/patientService";
import { visitService } from "@/features/visit/services/visitService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { listFilters } from "../rules/list-filters";
import { DeskPanel } from "../components/desk-panel";
import { TodayVisitsList } from "../components/today-visits-list";
import { VisitRegistration } from "../components/visit-registration";

export const metadata = { title: "Visit registration — Ahanex" };

// The front-desk page for a visit of a patient who is already registered. It opens on today's visited patients; "Revisit" opens the
// lookup (UHID) and the booking form.
// `?appointment=ID` opens the form with that held appointment checked in: the patient, doctor, session and token or time are already filled in.
export default async function VisitRegistrationPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "VISIT.NEW.ACCESS"); // this page
  if (!holdsAnywhere(actor, "VISIT.ADD") || !holdsAnywhere(actor, "PATIENT.VIEW")) forbidden();
  const params = (await searchParams) ?? {};
  const [options, visits] = await Promise.all([visitService.formOptions(actor), visitService.searchVisits(actor, listFilters(params))]);

  // An appointment for a returning patient (it has a patient). One for a person not registered yet belongs to New registration, so it is ignored here.
  const wanted = Number(params.appointment);
  let checkIn = null;
  let checkInPatient = null;
  if (Number.isInteger(wanted) && wanted > 0) {
    const found = await visitService.getAppointmentForCheckIn(actor, wanted);
    if (found?.patientId) {
      try {
        const { patient } = await patientService.get(actor, found.patientId);
        checkIn = found;
        checkInPatient = { id: patient.id, uhid: patient.uhid, fullName: patient.fullName, gender: patient.gender, dateOfBirth: patient.dateOfBirth, dobIsEstimated: patient.dobIsEstimated, mobileNo: patient.mobileNo, categoryName: patient.categoryName, isActive: patient.isActive };
      } catch {
        checkIn = null; // the patient cannot be opened by this user: the desk starts from a normal search
      }
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Visit registration</h1>
        <p className="text-sm text-muted-foreground">Today&apos;s visited patients. Choose Revisit to find a patient by UHID and book another visit.</p>
      </header>
      <DeskPanel
        key={checkIn?.id ?? "none"}
        mode="visit"
        canCheckIn
        startOpen={Boolean(checkIn)}
        canRegister={holdsAnywhere(actor, "PATIENT.ADD") && holdsAnywhere(actor, "PATIENT.REGISTER.ACCESS")}
        list={<TodayVisitsList result={visits} basePath="/clinic/visits/new" today={todayInClinic()} canOpenRecord={holdsAnywhere(actor, "PATIENT.RECORD.ACCESS")} rights={{ canEditPatient: holdsAnywhere(actor, "PATIENT.UPDATE.ACCESS") && holdsAnywhere(actor, "PATIENT.EDIT"), canCancel: holdsAnywhere(actor, "VISIT.CANCEL.ADD"), canRefund: holdsAnywhere(actor, "VISIT.REFUND.ADD") }} />}
      >
        <VisitRegistration options={options} checkIn={checkIn} checkInPatient={checkInPatient} />
      </DeskPanel>
    </div>
  );
}
