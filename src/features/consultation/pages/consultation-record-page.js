import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ClipboardCheck, ClipboardList, ClipboardPlus, FileText, History, Lock, UserRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { patientService } from "@/features/patient/services/patientService";
import { PatientRecordHeader } from "@/features/patient/components/patient-record-header";
import { assessmentService } from "@/features/assessment/services/assessmentService";
import { KnownAllergyAlert } from "@/features/assessment/components/known-allergy-alert";
import { AssessmentSummary } from "@/features/assessment/components/assessment-summary";
import { ageInYears } from "@/features/patient/rules/patient-normalize";
import { consultationService } from "@/features/consultation/services/consultationService";
import { StartConsultationButton } from "../components/start-consultation-button";
import { AddendumForm, ConsultationForm } from "../components/consultation-form";
import { AddendaList, ConsultationHistory, ConsultationReadTabs } from "../components/consultation-view";
import { ConsultationSectionNav } from "../components/consultation-nav";
import { buildAlerts } from "../components/consultation-alerts";
import { ConsultationLiveProvider } from "../components/consultation-live";
import { ConsultationSummary } from "../components/consultation-summary";
import { CollapsibleSection } from "../components/collapsible-section";
import { allergenWords, liveFromConsultation } from "../rules/consultation-live";
import { AssessmentHistory } from "@/features/assessment/components/assessment-history";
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
  let masters = null;
  let procedureChoices = null;
  let admissionDepartments = [];
  let admissionRoomTypes = [];
  try {
    record = await consultationService.get(actor, visitId); // View right and campus checked in the service
    [patientRecord, history] = await Promise.all([patientService.get(actor, record.visit.patientId), consultationService.history(actor, record.visit.patientId, { excludeVisitId: record.visit.id })]);
    if (record.canEdit) [items, masters, procedureChoices, admissionDepartments, admissionRoomTypes] = await Promise.all([consultationService.prescribableItems(actor), consultationService.prescriptionMasters(actor), consultationService.procedureChoices(actor), consultationService.admissionDepartments(actor), consultationService.admissionRoomTypes(actor)]);
  } catch (error) {
    if (error?.code === "VISIT_NOT_FOUND" || error?.code === "PATIENT_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { visit, consultation } = record;
  // The nursing initial assessment of this visit (needs the assessment View right; without it the summary is left out).
  let assessment = null;
  let canSeeAssessment = holdsAnywhere(actor, "OPD.ASSESS.VIEW");
  if (canSeeAssessment) {
    try {
      assessment = await assessmentService.summaryForVisit(actor, visit.id);
    } catch (error) {
      if (error?.code !== "FORBIDDEN") throw error;
      canSeeAssessment = false; // no right at the active campus: leave the summary out
    }
  }
  const { patient, allergies } = patientRecord;
  const knownAllergies = await assessmentService.knownAllergies(actor, patient.id);

  const noRight = <Card size="sm"><CardContent className="py-8 text-center text-sm text-muted-foreground">You do not have the right to view the initial assessment.</CardContent></Card>;
  const alerts = buildAlerts({ consultation, assessment: canSeeAssessment ? assessment : null, knownAllergies });
  // The medicine allergy of the patient (its words), so a prescribed medicine of the same name is flagged; the last completed consultation, for "Same as last visit".
  const drugWords = knownAllergies?.fields?.allergyDrug === "YES" ? allergenWords(knownAllergies.fields.allergyDrugDetails) : [];
  const drugAllergy = drugWords.length ? { words: drugWords } : null;
  const lastVisit = history[0] ? { visitId: history[0].visitId, visitDate: history[0].visitDate } : null;
  const attention = [
    assessment && canSeeAssessment && assessment.needsAttention ? "Needs attention" : null,
    canSeeAssessment && assessment?.fallRisk === "HIGH" ? "High fall risk" : null,
    canSeeAssessment && assessment?.pregHighRisk === "YES" ? "High-risk pregnancy" : null,
    consultation?.admission ? "Admission advised" : null,
  ].filter(Boolean);
  const historyNode = canSeeAssessment ? <AssessmentHistory assessment={assessment} /> : noRight;
  const assessmentNode = canSeeAssessment ? (
    <AssessmentSummary
      assessment={assessment}
      patient={patient}
      visit={{ id: visit.id, visitDate: visit.visitDate }}
      ageYears={patient.dateOfBirth ? ageInYears(patient.dateOfBirth) : null}
      canOpen={holdsAnywhere(actor, "OPD.ASSESS.ACCESS")}
    />
  ) : noRight;

  return (
    <ConsultationLiveProvider initial={liveFromConsultation(consultation)}>
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_19rem] xl:grid-cols-[11rem_minmax(0,1fr)_19rem]">
      <KnownAllergyAlert allergies={knownAllergies} />
      {/* The section menu as a rail on a wide screen; under the header on a narrower one. */}
      <div className="hidden xl:block">
        {consultation && <div className="sticky top-0"><ConsultationSectionNav rights={record.rights} vertical /></div>}
      </div>
      <div className="flex min-w-0 flex-col gap-3">
      {/* Fixed at the top of the column while the page scrolls. */}
      <div className="sticky top-0 z-20">
      <PatientRecordHeader patient={patient} allergies={allergies} canDeactivate={false} closeHref={paths.queue} compact>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-sm">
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
          {attention.map((a) => (
            <Badge key={a} variant="outline" className="border-transparent bg-destructive/10 text-destructive dark:text-stone-100">{a}</Badge>
          ))}
        </div>
      </PatientRecordHeader>
      {consultation && <div className="mt-1 xl:hidden"><ConsultationSectionNav rights={record.rights} /></div>}
      </div>

          {!consultation && (
            <>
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
            </>
          )}
          {consultation && record.canEdit && (
            <ConsultationForm
              consultation={consultation}
              items={items}
              masters={masters}
              procedureChoices={procedureChoices}
              admissionDepartments={admissionDepartments}
              admissionRoomTypes={admissionRoomTypes}
              rights={record.rights}
              visit={{ id: visit.id, visitNo: visit.visitNo, visitDate: visit.visitDate }}
              history={historyNode}
              assessment={assessmentNode}
              drugAllergy={drugAllergy}
              lastVisit={lastVisit}
            />
          )}
          {consultation && !record.canEdit && (
            <ConsultationReadTabs
              consultation={consultation}
              printHref={record.rights.prescription.print ? `${paths.record(visit.id)}/prescription` : null}
              rights={record.rights}
              history={historyNode}
              assessment={assessmentNode}
              addenda={
                <>
                  <AddendaList addenda={consultation.addenda} />
                  {record.canAddendum && (
                    <Card size="sm">
                      <CardContent>
                        <AddendumForm consultationId={consultation.id} visitId={visit.id} />
                      </CardContent>
                    </Card>
                  )}
                </>
              }
            />
          )}
        </div>
      <aside className="no-scrollbar flex flex-col gap-3 max-lg:order-first lg:sticky lg:top-0 lg:max-h-[calc(100svh-5rem)] lg:self-start lg:overflow-y-auto">
        {/* Fixed beside the form: it does not scroll with the page, only inside itself if the window is short. */}
        <ConsultationSummary alerts={alerts} />
        <Card size="sm">
          <CardContent className="no-scrollbar flex flex-col gap-3 overflow-y-auto">
            <ConsultationHistory history={history} bare />
            {consultation?.status === "COMPLETED" && record.rights.prescription.print && (
              <Button asChild variant="outline" size="sm">
                <Link href={`${paths.record(visit.id)}/prescription`}>
                  <FileText /> Print the prescription
                </Link>
              </Button>
            )}
            {consultation?.status === "COMPLETED" && record.rights.summary.view && (
              <Button asChild variant="outline" size="sm">
                <Link href={`${paths.record(visit.id)}/summary`}>
                  <ClipboardList /> OP treatment summary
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
          </CardContent>
        </Card>
      </aside>
    </div>
    </ConsultationLiveProvider>
  );
}
