import { forbidden, notFound } from "next/navigation";
import { Info } from "lucide-react";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { patientService } from "@/features/patient/services/patientService";
import { PatientVisitsPanel } from "@/features/visit/components/patient-visits-panel";
import { visitService } from "@/features/visit/services/visitService";
import { PatientClinicalPanel } from "../components/patient-clinical-panel";
import { PatientContactsPanel, PatientOverviewPanel } from "../components/patient-overview-panels";
import { PatientRecordHeader } from "../components/patient-record-header";
import { PatientRecordTabs } from "../components/patient-record-tabs";

export const metadata = { title: "Patient — Ahanex" };

// The one patient record every visit, bill and prescription will link to. Opening it is audited by the service.
const TABS = ["overview", "contacts", "clinical", "visits"];

export default async function PatientRecordPage({ params, searchParams }) {
  const { id } = await params;
  const query = (await searchParams) ?? {};
  const tab = TABS.includes(query.tab) ? query.tab : "overview";
  const actor = await requireUser();
  await requirePagePermission(actor, "PATIENT.RECORD.ACCESS"); // this page

  let record;
  try {
    record = await patientService.get(actor, id); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "PATIENT_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { patient, address, contacts, allergies, resolvedAllergies } = record;
  const canEditClinical = holdsAnywhere(actor, "PATIENT.CLINICAL.EDIT");
  const canDeactivate = holdsAnywhere(actor, "PATIENT.DEACTIVATE");
  const canEdit = holdsAnywhere(actor, "PATIENT.EDIT") && holdsAnywhere(actor, "PATIENT.UPDATE.ACCESS"); // the Edit button leads to a page of its own
  const canPhoto = holdsAnywhere(actor, "PATIENT.PHOTO.EDIT");
  const canViewVisits = holdsAnywhere(actor, "VISIT.ACCESS") && holdsAnywhere(actor, "VISIT.VIEW");
  const visits = canViewVisits ? await visitService.listForPatient(actor, patient.id) : [];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <BackButton href="/clinic/patients" label="Back to patients" />
        <span className="text-sm text-muted-foreground">Patients</span>
      </div>

      <PatientRecordHeader patient={patient} allergies={allergies} canDeactivate={canDeactivate} canEdit={canEdit} canPhoto={canPhoto} />

      <PatientRecordTabs
        allergyCount={allergies.length}
        overview={<PatientOverviewPanel patient={patient} />}
        contacts={<PatientContactsPanel address={address} contacts={contacts} />}
        clinical={<PatientClinicalPanel patientId={patient.id} medicalHistory={patient.medicalHistory} allergies={allergies} resolved={resolvedAllergies} canEdit={canEditClinical} />}
        defaultTab={tab}
        visits={
          canViewVisits ? (
            <PatientVisitsPanel
              patientId={patient.id}
              visits={visits}
              canBook={holdsAnywhere(actor, "VISIT.ADD") && holdsAnywhere(actor, "VISIT.NEW.ACCESS") && patient.isActive}
              canCancel={holdsAnywhere(actor, "VISIT.CANCEL.ADD")}
              canRefund={holdsAnywhere(actor, "VISIT.REFUND.ADD")}
              canSummary={holdsAnywhere(actor, "OPD.SUMMARY.VIEW") && holdsAnywhere(actor, "OPD.CONSULT.VIEW")}
            />
          ) : (
            <p className="flex items-center gap-2 rounded-md border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
              <Info className="size-4 shrink-0" />
              You do not have the right to see visits.
            </p>
          )
        }
      />
    </div>
  );
}
