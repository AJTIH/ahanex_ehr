import { ShieldAlert } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ageSexText } from "@/features/patient/rules/patient-normalize";

const dmy = (iso) => iso.split("-").reverse().join("/");

function Facts({ rows }) {
  return (
    <dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label} className="flex gap-2">
          <dt className="w-28 shrink-0 text-muted-foreground">{label}</dt>
          <dd className="min-w-0 font-medium break-words">{value || <span className="font-normal text-muted-foreground">—</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

// The first tab: who the patient is, the alerts, the visit, and what the consultation holds so far (saved values only).
//   knownAllergies: assessmentService.knownAllergies() or null    assessment: summary or null    consultation: the saved record or null
export function ConsultationOverview({ patient, visit, consultation, assessment, knownAllergies, statusBadge }) {
  const alerts = [];
  if (knownAllergies) alerts.push(...knownAllergies.lines.map((l) => `Allergy — ${l}`));
  if (assessment?.needsAttention) alerts.push(`Immediate attention required${assessment.escalationRemarks ? `: ${assessment.escalationRemarks}` : ""}`);
  if (assessment?.fallRisk === "HIGH") alerts.push("High fall risk");
  if (assessment?.pregHighRisk === "YES") alerts.push("High-risk pregnancy");
  if (consultation?.admission) alerts.push(`Admission advised (${consultation.admission.priority === "URGENT" ? "urgent" : "routine"}): waiting for the IP admission desk`);

  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <Card size="sm" className="xl:col-span-2">
        <CardHeader className="border-b">
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className="size-4" aria-hidden="true" /> Alerts
          </CardTitle>
        </CardHeader>
        <CardContent>
          {alerts.length === 0 ? (
            <p className="text-sm text-muted-foreground">{assessment ? "No alerts recorded." : "No alerts recorded. The initial assessment has not been done for this visit."}</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm font-medium text-destructive dark:text-stone-100">
              {alerts.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Patient</CardTitle>
        </CardHeader>
        <CardContent>
          <Facts
            rows={[
              ["Name", patient.fullName],
              ["UHID", patient.uhid],
              ["Age / sex", ageSexText(patient, new Date(), { unit: "years" })],
              ["Category", patient.categoryName],
            ]}
          />
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Visit</CardTitle>
          <div className="ml-auto">{statusBadge}</div>
        </CardHeader>
        <CardContent>
          <Facts
            rows={[
              ["Visit no", visit.visitNo],
              ["Date", dmy(visit.visitDate)],
              ["Doctor", visit.doctorName],
              ["Session", visit.sessionName],
              ["Token / slot", visit.tokenNo ? `Token ${visit.tokenNo}` : visit.slotStart],
            ]}
          />
        </CardContent>
      </Card>

      <Card size="sm" className="xl:col-span-2">
        <CardHeader className="border-b">
          <CardTitle>This consultation so far</CardTitle>
        </CardHeader>
        <CardContent>
          {!consultation ? (
            <p className="text-sm text-muted-foreground">Not started.</p>
          ) : (
            <Facts
              rows={[
                ["Chief complaint", consultation.chiefComplaint],
                ["Diagnosis", consultation.diagnoses.filter(Boolean).join("; ")],
                ["Medicines", consultation.prescriptions.length ? `${consultation.prescriptions.length} prescribed` : "None yet"],
                ["Procedures", (consultation.procedures ?? []).length ? `${consultation.procedures.length} requested` : "None yet"],
                ["Follow-up", consultation.followUpDate ? dmy(consultation.followUpDate) : null],
              ]}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
