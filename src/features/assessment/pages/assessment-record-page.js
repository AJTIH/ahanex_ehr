import { forbidden, notFound } from "next/navigation";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { CalendarDays, ClipboardCheck, Hash, ShieldAlert, Stethoscope } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { formatDateTime } from "@/lib/format-date-time";
import { ageInYears, ageSexText } from "@/features/patient/rules/patient-normalize";
import { assessmentService } from "@/features/assessment/services/assessmentService";
import { AssessmentForm } from "../components/assessment-form";
import { KnownAllergyAlert } from "../components/known-allergy-alert";
import { AssessmentSectionNav } from "../components/assessment-section-nav";
import { ageBand, allergyBrief, pregnancyEligible } from "../rules/assessment-rules";

export const metadata = { title: "Initial assessment — Ahanex" };

const initials = (name) => String(name ?? "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
const dmy = (iso) => iso.split("-").reverse().join("/");

// One fact of the patient card: an icon and the text (the label is for screen readers only).
function Line({ icon: Icon, label, children }) {
  return (
    <li className="flex items-start gap-2.5">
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
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_20rem] [--border:var(--sidebar-border)] [--input:var(--sidebar-border)] **:data-[slot=card]:ring-(--sidebar-border)">
      {!formAsksAllergies && <KnownAllergyAlert allergies={knownAllergies} />}
      <div className="flex min-w-0 flex-col gap-3">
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
      <aside className="max-lg:order-first lg:sticky lg:top-0 lg:h-[calc(100svh-5rem)] lg:self-start">
        {/* Fixed beside the form: it does not scroll with the page, and scrolls inside itself only if the window is too short for it. */}
        <Card size="sm" className="h-full">
          <CardContent className="flex flex-col gap-3 overflow-y-auto">
            <div
              role="status"
              className={`rounded-md border px-3 py-2 text-sm ${brief.state === "PRESENT" ? "border-destructive/50 dark:border-stone-100/50 bg-destructive/10 text-destructive dark:text-stone-100" : brief.state === "NONE" ? "border-chart-2/50 bg-chart-2/10 text-chart-2" : "border-chart-3/50 bg-chart-3/10 text-chart-3"}`}
            >
              <span className="flex items-center gap-1.5 font-semibold">
                <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
                {brief.state === "PRESENT" ? "Allergies" : brief.state === "NONE" ? "No known allergies" : "Allergy status not recorded"}
              </span>
              {brief.state !== "PRESENT" && knownAllergies && (
                <ul className="mt-1 flex flex-col gap-0.5 font-medium text-destructive dark:text-stone-100">
                  <li className="text-xs uppercase">Recorded earlier</li>
                  {knownAllergies.lines.map((line) => <li key={line}>{line}</li>)}
                  {knownAllergies.reaction && <li className="text-xs font-normal">{knownAllergies.reaction}</li>}
                </ul>
              )}
              {brief.state === "PRESENT" && (
                <ul className="mt-1 flex flex-col gap-0.5">
                  {brief.lines.map((line) => <li key={line}>{line}</li>)}
                  {brief.reaction && <li className="text-xs opacity-90">{brief.reaction}</li>}
                </ul>
              )}
            </div>
            <div className="flex items-center gap-3">
              <Avatar className="size-16">
                {patient.photoFileName && <AvatarImage src={`/api/patients/${patient.id}/photo?v=${encodeURIComponent(patient.photoFileName)}`} alt="Patient photo" />}
                <AvatarFallback className="bg-primary/10 text-lg text-primary">{initials(patient.fullName)}</AvatarFallback>
              </Avatar>
              <div className="flex min-w-0 flex-col">
                <span className="truncate font-medium">{patient.fullName}</span>
                <span className="font-mono text-xs text-muted-foreground">{patient.uhid}</span>
                <span className="text-xs text-muted-foreground">{ageSexText(patient)}</span>
              </div>
            </div>
            <ul className="flex flex-col gap-2 text-sm">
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
                <span className="block text-xs text-muted-foreground">{assessment ? formatDateTime(assessment.startedAt) : "Assessment time is recorded at the first save"}</span>
              </Line>
            </ul>
            <p className="text-xs text-muted-foreground">Vital alerts use {age === null ? "adult limits (age not recorded)" : ageBand(age) === "child" ? "child limits" : "adult limits"}.</p>
            <AssessmentSectionNav showPregnancy={showPregnancy} />
          </CardContent>
        </Card>
      </aside>
    </div>
  );
}
