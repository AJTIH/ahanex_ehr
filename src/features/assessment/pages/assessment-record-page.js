import { forbidden, notFound } from "next/navigation";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { CalendarDays, ClipboardCheck, Hash, Stethoscope } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { formatDateTime } from "@/lib/format-date-time";
import { ageInYears, ageSexText } from "@/features/patient/rules/patient-normalize";
import { assessmentService } from "@/features/assessment/services/assessmentService";
import { AssessmentForm } from "../components/assessment-form";
import { KnownAllergyAlert } from "../components/known-allergy-alert";
import { AssessmentSectionNav } from "../components/assessment-section-nav";
import { AssessmentLiveProvider } from "../components/assessment-live";
import { AssessmentLiveCard } from "../components/assessment-live-card";
import { AssessmentBannerChips } from "../components/assessment-banner-chips";
import { liveFromAssessment } from "../rules/assessment-live";
import { ageBand, allergyBrief, pregnancyEligible } from "../rules/assessment-rules";

export const metadata = { title: "Initial assessment — Ahanex" };

const initials = (name) => String(name ?? "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
const dmy = (iso) => iso.split("-").reverse().join("/");

// One fact of the patient card: an icon and the text (the label is for screen readers only).
function Line({ icon: Icon, label, children }) {
  return (
    <li className="flex items-center gap-2">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0">
        <span className="sr-only">{label}: </span>
        {children}
      </span>
    </li>
  );
}

// One visit's initial assessment. Section A (patient information) is read from the registration and the visit, never typed: the form below
// holds sections B to I. Opening it is audited by the service.
export default async function AssessmentRecordPage({ params }) {
  const { visitId } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "OPD.ASSESS.ACCESS"); // this page

  let record;
  try {
    record = await assessmentService.get(actor, visitId); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "VISIT_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { visit, patient, assessment } = record;
  const age = patient.dateOfBirth ? ageInYears(patient.dateOfBirth) : null;
  const showPregnancy = pregnancyEligible(patient);
  const brief = allergyBrief(assessment ?? {});
  const medicines = record.canEdit ? await assessmentService.medicineOptions(actor) : [];

  const knownAllergies = await assessmentService.knownAllergies(actor, patient.id);
  // The form opens its own allergy window while the answers of this visit are still missing; the earlier allergies are then shown in the card instead of a second window.
  const formAsksAllergies = record.canEdit && !assessment?.allergyVerifiedBy && (brief.state === "NOT_VERIFIED" || Boolean(knownAllergies));

  return (
    <AssessmentLiveProvider initial={liveFromAssessment(assessment, { band: ageBand(age), showPregnancy })}>
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_19rem] xl:grid-cols-[12rem_minmax(0,1fr)_19rem] [--border:var(--sidebar-border)] [--input:var(--sidebar-border)] **:data-[slot=card]:ring-(--sidebar-border)">
      {!formAsksAllergies && <KnownAllergyAlert allergies={knownAllergies} />}
      <div className="hidden xl:block">
        <div className="sticky top-0"><AssessmentSectionNav showPregnancy={showPregnancy} vertical /></div>
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        {/* Fixed at the top of the column while the page scrolls: who the patient is, the visit and what needs watching. */}
        <div className="sticky top-0 z-20 flex flex-col gap-1">
          <Card size="sm">
            <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Avatar className="size-12">
                {patient.photoFileName && <AvatarImage src={`/api/patients/${patient.id}/photo?v=${encodeURIComponent(patient.photoFileName)}`} alt="Patient photo" />}
                <AvatarFallback className="bg-primary/10 text-primary">{initials(patient.fullName)}</AvatarFallback>
              </Avatar>
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-base font-semibold">{patient.fullName}</span>
                <span className="text-xs text-muted-foreground">
                  <span className="font-mono">{patient.uhid}</span> · {ageSexText(patient)}
                </span>
              </div>
              <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                <Line icon={Hash} label="Visit">
                  <span className="font-mono font-medium">{visit.visitNo}</span>
                  <Badge variant="outline" className="ml-2 border-transparent bg-primary/10 text-primary">{visit.visitType === "NEW" ? "New" : "Revisit"}</Badge>
                </Line>
                <Line icon={CalendarDays} label="Visit date">
                  {dmy(visit.visitDate)} · {visit.sessionName} · {visit.tokenNo ? `Token ${visit.tokenNo}` : visit.slotStart}
                </Line>
                <Line icon={Stethoscope} label="Doctor">{visit.doctorName}</Line>
                <Line icon={ClipboardCheck} label="Assessed by">
                  {assessment?.createdByName ?? actor.displayName}
                  <span className="ml-1 text-xs text-muted-foreground">{assessment ? formatDateTime(assessment.startedAt) : "(time recorded at the first save)"}</span>
                </Line>
              </ul>
              <div className="ml-auto flex flex-wrap items-center gap-1.5">
                <AssessmentBannerChips />
              </div>
            </CardContent>
          </Card>
          <div className="xl:hidden"><AssessmentSectionNav showPregnancy={showPregnancy} /></div>
        </div>
        <AssessmentForm
          key={`${visit.id}-${assessment?.updatedAt ?? "new"}`}
          assessment={assessment}
          historyPrefill={record.previousHistory}
          prefill={record.canEdit && !assessment?.allergyVerifiedBy ? (knownAllergies?.fields ?? null) : null}
          visit={{ id: visit.id, visitNo: visit.visitNo, visitDate: visit.visitDate }}
          medicines={medicines}
          history={record.vitalHistory}
          showPregnancy={showPregnancy}
          band={ageBand(age)}
          canEdit={record.canEdit}
          readOnlyReason={record.readOnlyReason}
        />
      </div>
      <aside className="no-scrollbar flex flex-col gap-3 max-lg:order-first lg:sticky lg:top-0 lg:max-h-[calc(100svh-5rem)] lg:self-start lg:overflow-y-auto">
        <AssessmentLiveCard earlier={brief.state !== "PRESENT" ? knownAllergies : null} />
        <p className="px-1 text-xs text-muted-foreground">Vital alerts use {age === null ? "adult limits (age not recorded)" : ageBand(age) === "child" ? "child limits" : "adult limits"}.</p>
      </aside>
    </div>
    </AssessmentLiveProvider>
  );
}
