import Link from "next/link";
import { AlertTriangle, ClipboardCheck, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/format-date-time";
import {
  CLINICAL_SIGNS,
  CONSCIOUSNESS,
  FALL_FACTORS,
  FALL_RISK_LABELS,
  HISTORY_CONDITIONS,
  MOBILITY,
  NUTRITION,
  ORIENTATION,
  PAIN_CHARACTER,
  PAIN_FACES,
  PAIN_TYPE,
  PATIENT_CONDITION,
  PREG_STATUS,
  SEVERITY_LABELS,
  VITALS,
  paths,
} from "../constants/assessment-constants";
import { abnormalVitals, allergyBrief, ageBand, bmi, gestationalAge, vitalFlag } from "../rules/assessment-rules";

const label = (list, value) => list.find((o) => o.value === value)?.label ?? null;
const tick = (list, a) => list.filter(([name]) => a[name]).map(([, text]) => text);

function Block({ title, children }) {
  if (!children) return null;
  return (
    <div className="flex flex-col gap-1">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
      {children}
    </div>
  );
}

// The initial assessment as a read-only summary for another screen (the consultation): allergies first, then the complaints, vital signs (abnormal
// ones in red), history, general and pain findings, fall risk, pregnancy and the nursing notes.
//   assessment: assessmentService.summaryForVisit() or null    patient: { dateOfBirth }    visit: { id, visitDate }    canOpen: the user may open the assessment page
export function AssessmentSummary({ assessment, patient, visit, ageYears, canOpen = false, bare = false }) {
  if (!assessment) {
    return (
      <Card size="sm">
        <CardContent className="flex items-center gap-2 text-sm text-chart-3">
          <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
          Initial assessment not done yet for this visit.
          {canOpen && <Link href={paths.record(visit.id)} className="ml-auto text-primary underline-offset-4 hover:underline">Open</Link>}
        </CardContent>
      </Card>
    );
  }

  const band = ageBand(ageYears);
  const a = assessment;
  const done = a.status === "COMPLETED";
  const allergy = allergyBrief(a);
  const bmiValue = bmi(a.weightKg, a.heightCm);
  const abnormal = new Set(abnormalVitals(a, band).map((x) => x.key));
  const vitalItems = VITALS.filter(([key]) => key !== "painScore" && a[key] !== null).map(([key, name, unit]) => ({ key, name, unit, value: a[key], flag: vitalFlag(key, a[key], band) }));
  if (bmiValue !== null) vitalItems.push({ key: "bmi", name: "BMI", unit: "kg/m²", value: bmiValue, flag: vitalFlag("bmi", bmiValue, band) });

  const history = [...tick(HISTORY_CONDITIONS, a), a.hxOtherConditions].filter(Boolean);
  const historyText = [
    a.hxSurgeries && `Surgeries: ${a.hxSurgeries}`,
    a.hxMedications && `Medications: ${a.hxMedications}`,
    a.hxFamily && `Family: ${a.hxFamily}`,
    a.hxHospitalization && `Hospitalization: ${a.hxHospitalization}`,
  ].filter(Boolean);
  const general = [
    label(CONSCIOUSNESS, a.gcConsciousness),
    label(ORIENTATION, a.gcOrientation),
    label(MOBILITY, a.gcMobility),
    label(NUTRITION, a.gcNutrition),
    ...tick(CLINICAL_SIGNS, a),
  ].filter(Boolean);
  const face = a.painScore !== null ? PAIN_FACES[a.painScore] : null;
  const pain = [a.painPresent === "YES" ? "Pain present" : a.painPresent === "NO" ? "No pain" : null, a.painLocation, a.painDuration, label(PAIN_TYPE, a.painType), label(PAIN_CHARACTER, a.painCharacter)].filter(Boolean);
  const falls = tick(FALL_FACTORS, a);
  const ga = a.pregLmp ? gestationalAge(a.pregLmp, visit.visitDate) : null;
  const preg = a.pregApplicable === "YES" || a.pregStatus
    ? [label(PREG_STATUS, a.pregStatus), a.pregLmp && `LMP ${a.pregLmp.split("-").reverse().join("/")}`, a.pregEdd && `EDD ${a.pregEdd.split("-").reverse().join("/")}`, ga && `${ga.weeks}w ${ga.days}d`, a.pregHighRisk === "YES" ? "High-risk" : null].filter(Boolean)
    : [];

  return (
    <Card size="sm" className={bare ? "rounded-none bg-transparent shadow-none ring-0" : undefined}>
      <CardHeader className="flex flex-row flex-wrap items-center gap-2 border-b">
        <CardTitle className="flex items-center gap-2"><ClipboardCheck className="size-4" aria-hidden="true" /> Initial assessment</CardTitle>
        <Badge variant="outline" className={done ? "border-transparent bg-chart-2/15 text-chart-2" : "border-transparent bg-destructive/15 text-destructive dark:text-stone-100"}>
          {done ? "Completed" : "Not completed"}
        </Badge>
        <span className="text-xs text-muted-foreground">
          {a.createdByName ? `by ${a.createdByName}` : ""}
          {a.startedAt ? ` · ${formatDateTime(a.startedAt)}` : ""}
        </span>
        {canOpen && <Link href={paths.record(visit.id)} className="ml-auto text-sm text-primary underline-offset-4 hover:underline">Open</Link>}
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <div
          role="status"
          className={`flex flex-wrap items-center gap-x-2 rounded-md border px-3 py-2 ${allergy.state === "PRESENT" ? "border-destructive/50 dark:border-stone-100/50 bg-destructive/10 text-destructive dark:text-stone-100" : allergy.state === "NONE" ? "border-chart-2/50 bg-chart-2/10 text-chart-2" : "border-chart-3/50 bg-chart-3/10 text-chart-3"}`}
        >
          <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
          <span className="font-semibold">{allergy.state === "PRESENT" ? "Allergies" : allergy.state === "NONE" ? "No known allergies" : "Allergy status not recorded"}</span>
          {allergy.state === "PRESENT" && <span>{[...allergy.lines, allergy.reaction].filter(Boolean).join(" · ")}</span>}
        </div>

        {a.needsAttention && (
          <p role="status" className="rounded-md bg-destructive/10 px-3 py-2 font-medium text-destructive dark:text-stone-100">
            Immediate attention required{a.escalationRemarks ? `: ${a.escalationRemarks}` : "."}
          </p>
        )}

        <Block title="Chief complaints">
          {a.complaints.length > 0 && (
            <ul className="flex flex-col gap-0.5">
              {a.complaints.map((c, i) => (
                <li key={i}>
                  <span className="font-medium">{c.complaint}</span>
                  {[c.duration, c.onset, c.severity ? SEVERITY_LABELS[c.severity] : null, c.location, c.associatedSymptoms && `with ${c.associatedSymptoms}`, c.previousTreatment && `treated: ${c.previousTreatment}`].filter(Boolean).map((t) => ` · ${t}`).join("")}
                </li>
              ))}
            </ul>
          )}
        </Block>

        <Block title="Vital signs">
          {vitalItems.length > 0 && (
            <ul className="flex flex-wrap gap-1.5">
              {vitalItems.map((v) => (
                <li key={v.key} className={`rounded-md px-2 py-1 ${abnormal.has(v.key) ? "bg-destructive font-semibold text-white" : "bg-muted"}`}>
                  <span className={abnormal.has(v.key) ? "opacity-90" : "text-muted-foreground"}>{v.name}</span> {v.value} {v.unit}
                  {v.flag && <span className="ml-1 text-xs uppercase">{v.flag === "HIGH" ? "high" : "low"}</span>}
                </li>
              ))}
            </ul>
          )}
        </Block>

        <Block title="Medical history">
          {(history.length > 0 || historyText.length > 0) && (
            <div className="flex flex-col gap-0.5">
              {history.length > 0 && <span>{history.join(", ")}</span>}
              {historyText.map((t) => <span key={t} className="text-muted-foreground">{t}</span>)}
            </div>
          )}
        </Block>

        <Block title="General">{general.length > 0 && <span>{general.join(" · ")}</span>}</Block>
        <Block title="Pain">
          {(face || pain.length > 0) && (
            <span>
              {face ? <><span aria-hidden="true">{face.emoji}</span> {a.painScore}/10 · {face.label}</> : null}
              {face && pain.length > 0 ? " · " : ""}
              {pain.join(" · ")}
            </span>
          )}
        </Block>
        <Block title="Fall risk">
          {a.fallRisk && (
            <span>
              <Badge variant="outline" className={`border-transparent ${a.fallRisk === "HIGH" ? "bg-destructive/15 text-destructive dark:text-stone-100" : a.fallRisk === "MODERATE" ? "bg-chart-3/20 text-chart-3" : "bg-chart-2/15 text-chart-2"}`}>{FALL_RISK_LABELS[a.fallRisk]}</Badge>
              {falls.length > 0 ? ` ${falls.join(", ")}` : ""}
              {a.fallPrecautions ? ` · Precautions: ${a.fallPrecautions}` : ""}
            </span>
          )}
        </Block>
        <Block title="Pregnancy">{preg.length > 0 && <span>{preg.join(" · ")}</span>}</Block>
        <Block title="Nursing notes">
          {(a.patientCondition || a.nursingObservations || a.nursingInstructions) && (
            <div className="flex flex-col gap-0.5">
              {a.patientCondition && <span>Condition: {label(PATIENT_CONDITION, a.patientCondition)}</span>}
              {a.nursingObservations && <span>{a.nursingObservations}</span>}
              {a.nursingInstructions && <span className="text-muted-foreground">Instructions: {a.nursingInstructions}</span>}
            </div>
          )}
        </Block>
      </CardContent>
    </Card>
  );
}
