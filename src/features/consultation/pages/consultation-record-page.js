import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ClipboardPlus, FileText, Lock, UserRound } from "lucide-react";
import { BackButton } from "@/components/common/back-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { patientService } from "@/features/patient/services/patientService";
import { PatientRecordHeader } from "@/features/patient/components/patient-record-header";
import { consultationService } from "@/features/consultation/services/consultationService";
import { StartConsultationButton } from "../components/start-consultation-button";
import { AddendumForm, ConsultationForm } from "../components/consultation-form";
import { AddendaList, ConsultationHistory, ConsultationView } from "../components/consultation-view";
import { paths } from "../constants/consultation-constants";

export const metadata = { title: "Consultation — Ahanex" };

const dmy = (iso) => iso.split("-").reverse().join("/");

// The one badge that tells where this visit's consultation stands.
function stateBadge(visit, consultation) {
  if (visit.status === "CANCELLED") return <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">Cancelled</Badge>;
  if (consultation?.status === "COMPLETED") return <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">Completed</Badge>;
  if (consultation) return <Badge variant="outline" className="border-transparent bg-chart-4/15 text-chart-4">In progress</Badge>;
  return <Badge variant="outline" className="border-transparent bg-chart-3/15 text-chart-3">Not started</Badge>;
}

// One visit's consultation: the patient at the top (allergies cannot be missed), a visit strip, the form (doctor, in progress) or the locked
// record, and the patient's earlier consultations beside it. Opening it is audited by the service.
export default async function ConsultationRecordPage({ params }) {
  const { visitId } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "OPD.QUEUE.ACCESS"); // this page

  let record;
  let patientRecord;
  let history;
  let items = [];
  try {
    record = await consultationService.get(actor, visitId); // View right and campus checked in the service
    [patientRecord, history] = await Promise.all([patientService.get(actor, record.visit.patientId), consultationService.history(actor, record.visit.patientId, { excludeVisitId: record.visit.id })]);
    if (record.canEdit) items = await consultationService.prescribableItems(actor);
  } catch (error) {
    if (error?.code === "VISIT_NOT_FOUND" || error?.code === "PATIENT_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { visit, consultation } = record;
  const { patient, allergies } = patientRecord;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <BackButton href={paths.queue} label="Back to the queue" />
        <span className="text-sm text-muted-foreground">Emr / Consultations</span>
      </div>

      <PatientRecordHeader patient={patient} allergies={allergies} canDeactivate={false} />

      <Card size="sm">
        <CardContent className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          <span className="flex items-center gap-2">
            <span className="text-xs tracking-wide text-muted-foreground uppercase">Visit</span>
            <span className="font-mono font-medium">{visit.visitNo}</span>
            {stateBadge(visit, consultation)}
          </span>
          <span className="flex items-center gap-1.5">
            <UserRound className="size-4 text-muted-foreground" aria-hidden="true" />
            {visit.doctorName}
          </span>
          <span className="text-muted-foreground">
            {dmy(visit.visitDate)} · {visit.sessionName} · {visit.tokenNo ? `Token ${visit.tokenNo}` : visit.slotStart}
          </span>
        </CardContent>
      </Card>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <div className="flex flex-col gap-3">
          {!consultation && (
            <Card size="sm">
              <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
                <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  {record.canStart ? <ClipboardPlus className="size-6" aria-hidden="true" /> : <Lock className="size-6" aria-hidden="true" />}
                </span>
                <div className="flex flex-col gap-1">
                  <p className="font-medium">{record.canStart ? "Ready to start" : "No consultation recorded"}</p>
                  <p className="max-w-md text-sm text-muted-foreground">
                    {record.canStart ? "Starting opens the working screen for vitals, diagnosis and the prescription." : record.startBlockedReason}
                  </p>
                </div>
                {record.canStart && <StartConsultationButton visitId={visit.id} />}
              </CardContent>
            </Card>
          )}
          {consultation && record.canEdit && <ConsultationForm consultation={consultation} items={items} visit={{ id: visit.id, visitNo: visit.visitNo, visitDate: visit.visitDate }} />}
          {consultation && !record.canEdit && (
            <>
              <ConsultationView consultation={consultation} />
              <AddendaList addenda={consultation.addenda} />
              {record.canAddendum && (
                <Card size="sm">
                  <CardContent>
                    <AddendumForm consultationId={consultation.id} visitId={visit.id} />
                  </CardContent>
                </Card>
              )}
            </>
          )}
        </div>
        <aside className="flex flex-col gap-3 lg:sticky lg:top-4">
          <ConsultationHistory history={history} />
          {consultation?.status === "COMPLETED" && (
            <Button asChild variant="outline" size="sm">
              <Link href={`${paths.record(visit.id)}/prescription`}>
                <FileText /> Print the prescription
              </Link>
            </Button>
          )}
          {holdsAnywhere(actor, "PATIENT.RECORD.ACCESS") && (
            <Button asChild variant="outline" size="sm">
              <Link href={`/clinic/patients/${patient.id}`}>
                <UserRound /> Open the patient record
              </Link>
            </Button>
          )}
        </aside>
      </div>
    </div>
  );
}
