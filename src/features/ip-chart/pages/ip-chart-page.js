import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft, Pill } from "lucide-react";
import { requirePagePermission, requireUser, holdsAnywhere } from "@/lib/auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AssessmentSummary } from "@/features/assessment/components/assessment-summary";
import { FALL_RISK_LABELS } from "@/features/assessment/constants/assessment-constants";
import { ageBand, vitalFlag } from "@/features/assessment/rules/assessment-rules";
import { ageInYears, ageSexText } from "@/features/patient/rules/patient-normalize";
import { paths } from "@/features/ip-admission/constants/ip-admission-constants";
import { ipChartService } from "@/features/ip-chart/services/ipChartService";
import { ChartSection } from "../components/chart-section";
import { CHART_SECTIONS, SECTION_ORDER } from "../constants/chart-sections";

export const metadata = { title: "Clinical chart — Ahanex" };

const dmy = (iso) => iso.split("-").reverse().join("/");
const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const day = (iso) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

// The clinical chart of one admission: where the patient is, the latest vital signs and today's fluid balance, the nursing assessment of the OP visit the patient
// came from, then every section (vitals, intake and output, rounds, nursing notes, care plan, wound care, diet, fall risk, handover).
export default async function IpChartPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.CHART.ACCESS"); // this page
  let chart;
  try {
    chart = await ipChartService.get(actor, id); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "ADMISSION_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { admission: a, entries, rights, bed, sourceAssessment, today } = chart;
  const ageYears = a.patient.dateOfBirth ? ageInYears(a.patient.dateOfBirth) : null;
  const band = ageBand(ageYears);
  const latest = entries.vitals[0] ?? null;
  const todayRows = entries.intakeOutput.filter((e) => day(e.recordedAt) === today);
  const intake = todayRows.filter((e) => e.direction === "IN").reduce((t, e) => t + e.amountMl, 0);
  const output = todayRows.filter((e) => e.direction === "OUT").reduce((t, e) => t + e.amountMl, 0);
  const diet = entries.diet.find((d) => !d.closedAt) ?? null;
  const fall = entries.fallRisk[0] ?? null;
  const openCare = entries.carePlan.filter((c) => !c.closedAt).length;
  const standing = a.status === "ADMITTED";

  const vitalChips = latest
    ? CHART_SECTIONS.vitals.fields
        .filter((f) => f.type !== "text" && latest[f.name] !== null)
        .map((f) => ({ ...f, value: latest[f.name], flag: vitalFlag(f.name, latest[f.name], band) }))
    : [];

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-wrap items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to the admission">
          <Link href={paths.admission(a.id)}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="flex flex-wrap items-center gap-2 font-heading text-2xl font-bold tracking-tight">
            Clinical chart <span className="font-mono text-lg">{a.ipNo}</span>
            {!standing && <Badge variant="outline">Cancelled</Badge>}
          </h1>
          <p className="text-sm text-muted-foreground">
            {a.patient.fullName} · {a.patient.uhid} · {ageSexText(a.patient, new Date(), { unit: "years" })} · {a.departmentName} · {a.consultantDoctorName}
            {bed.current ? ` · ${bed.current.buildingName} / ${bed.current.roomName} bed ${bed.current.bedNo}` : " · no bed yet"}
          </p>
        </div>
      </header>

      <nav aria-label="Chart sections" className="no-scrollbar flex gap-0.5 overflow-x-auto rounded-lg border bg-muted p-1">
        {SECTION_ORDER.map((key) => (
          <a key={key} href={`#sec-${key}`} className="inline-flex h-8 flex-none items-center rounded-md px-3 text-sm font-medium whitespace-nowrap text-foreground/70 hover:bg-background hover:text-foreground">
            {CHART_SECTIONS[key].title}
          </a>
        ))}
      </nav>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>At a glance</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2 text-sm">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Latest vitals{latest ? ` · ${when(latest.recordedAt)}` : ""}</span>
            {vitalChips.length === 0 && <span className="text-muted-foreground">none recorded</span>}
            {vitalChips.map((v) => (
              <span key={v.name} className={`rounded-md px-2 py-0.5 ${v.flag ? "bg-destructive font-semibold text-white" : "bg-muted"}`}>
                <span className={v.flag ? "opacity-90" : "text-muted-foreground"}>{v.label}</span> {v.value}
                {v.unit ? ` ${v.unit}` : ""}
              </span>
            ))}
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-1">
            <span>
              <span className="text-muted-foreground">Today&apos;s fluids </span>
              In {intake} ml · Out {output} ml · <span className="font-medium tabular-nums">{intake - output > 0 ? "+" : ""}{intake - output} ml</span>
            </span>
            <span>
              <span className="text-muted-foreground">Diet </span>
              {diet ? `${CHART_SECTIONS.diet.fields[0].options.find((o) => o.value === diet.dietType)?.label ?? diet.dietType} (from ${dmy(diet.startDate)})` : "none ordered"}
            </span>
            <span>
              <span className="text-muted-foreground">Fall risk </span>
              {fall ? FALL_RISK_LABELS[fall.riskLevel] : "not assessed"}
            </span>
            <span>
              <span className="text-muted-foreground">Care plan </span>
              {openCare} open
            </span>
          </div>
        </CardContent>
      </Card>

      {sourceAssessment && (
        <section className="flex flex-col gap-1">
          <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Nursing assessment at the OP visit</h2>
          <AssessmentSummary assessment={sourceAssessment} patient={a.patient} visit={{ id: a.visitId, visitDate: a.admittedAt.slice(0, 10) }} ageYears={ageYears} canOpen={holdsAnywhere(actor, "OPD.ASSESS.ACCESS")} />
        </section>
      )}

      {SECTION_ORDER.map((key) => (
        <ChartSection key={key} sectionKey={key} entries={entries[key]} canAdd={rights[key].add} admission={{ id: a.id, ipNo: a.ipNo }} ageYears={ageYears} today={today} />
      ))}

      <Card size="sm">
        <CardContent className="flex items-center gap-2 text-sm text-muted-foreground">
          <Pill className="size-4 shrink-0" aria-hidden="true" />
          The medication chart (scheduled doses and what was given) comes with Medicine usage.
        </CardContent>
      </Card>
    </div>
  );
}
