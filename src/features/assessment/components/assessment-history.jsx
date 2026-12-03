import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { HISTORY_CONDITIONS } from "../constants/assessment-constants";
import { allergyBrief } from "../rules/assessment-rules";

function Row({ label, children }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
      <dt className="w-44 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 whitespace-pre-wrap">{children || <span className="text-muted-foreground">Not recorded</span>}</dd>
    </div>
  );
}

// The patient's medical and surgical history as the nurse recorded it in the initial assessment of this visit (read only).
//   assessment: assessmentService.summaryForVisit() or null
export function AssessmentHistory({ assessment: a }) {
  if (!a) {
    return (
      <Card size="sm">
        <CardContent className="py-8 text-center text-sm text-muted-foreground">The initial assessment has not been done for this visit, so no history is recorded yet.</CardContent>
      </Card>
    );
  }
  const conditions = [...HISTORY_CONDITIONS.filter(([name]) => a[name]).map(([, text]) => text), a.hxOtherConditions].filter(Boolean);
  const allergy = allergyBrief(a);
  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>Medical and surgical history</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="flex flex-col gap-2.5 text-sm">
          <Row label="Medical conditions">{conditions.join(", ")}</Row>
          <Row label="Previous surgeries">{a.hxSurgeries}</Row>
          <Row label="Previous hospitalization">{a.hxHospitalization}</Row>
          <Row label="Current medications">{a.hxMedications}</Row>
          <Row label="Family history">{a.hxFamily}</Row>
          <Row label="Allergies">{allergy.state === "PRESENT" ? [...allergy.lines, allergy.reaction].filter(Boolean).join(" · ") : allergy.state === "NONE" ? "No known allergies" : ""}</Row>
        </dl>
      </CardContent>
    </Card>
  );
}
