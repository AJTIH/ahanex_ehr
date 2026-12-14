import { forbidden, notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PrintButton } from "@/components/common/print-button";
import { holdsAnywhere, requireUser } from "@/lib/auth";
import { campusNameOf } from "@/lib/print/campus-name";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { LABELS as ADMISSION_LABELS } from "@/features/ip-admission/constants/ip-admission-constants";
import { LABELS } from "@/features/ip-discharge/constants/discharge-constants";
import { ipDischargeSummaryService } from "@/features/ip-discharge-summary/services/ipDischargeSummaryService";

export const metadata = { title: "Discharge summary — Ahanex" };

const when = (iso) => (iso ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) : null);
const FLAGS = { NORMAL: "Normal", ABNORMAL: "Abnormal", CRITICAL: "Critical" };

// A heading bar and its body; a section with nothing written is left out of the document.
function Section({ title, children, keep = true }) {
  if (!children) return null;
  return (
    <section className={`flex flex-col gap-1 ${keep ? "break-inside-avoid" : ""}`}>
      <h2 className="border-b border-foreground/70 pb-0.5 text-[11px] font-bold tracking-[0.12em] uppercase">{title}</h2>
      <div className="text-[13px] leading-relaxed whitespace-pre-wrap">{children}</div>
    </section>
  );
}

// One row of the patient block: label and value, both shown even when the value is empty.
const Cell = ({ label, children, wide = false }) => (
  <div className={`flex flex-col border-b border-r border-foreground/30 px-2 py-1 ${wide ? "col-span-2" : ""}`}>
    <span className="text-[9px] tracking-wider text-muted-foreground uppercase">{label}</span>
    <span className="text-[13px] font-semibold break-words">{children || "—"}</span>
  </div>
);

// The discharge summary as a document: an A4 sheet with the letterhead, the patient block, the clinical sections and the signature block. On the screen it
// sits on a grey desk; Print / Save as PDF produces the same A4 page (the browser's "Save as PDF" is the PDF).
export default async function DischargePrintPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  if (!holdsAnywhere(actor, "IP.DISCHARGE.PRINT")) forbidden();
  let r;
  try {
    r = await ipDischargeSummaryService.printDocument(actor, id);
  } catch (error) {
    if (error?.code === "ADMISSION_NOT_FOUND" || error?.code === "IP_DISCHARGE_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { admission: a, discharge: d, results, services } = r;
  const draft = d.status !== "APPROVED";
  const doctor = d.doctorName ?? a.consultantDoctorName;

  return (
    <div className="mx-auto flex w-full max-w-[210mm] flex-col gap-3 print:max-w-none">
      <style>{`@page { size: A4; margin: 12mm; } @media print { body { background: white !important; } }`}</style>
      <div className="flex items-center justify-between gap-2 print:hidden">
        <Button asChild variant="ghost" size="sm">
          <Link href={`/ip/admissions/${a.id}/discharge`}><ArrowLeft /> Back to the discharge summary</Link>
        </Button>
        <PrintButton label="Print / Save as PDF" />
      </div>

      <article className="relative flex min-h-[270mm] flex-col gap-4 bg-white p-[12mm] text-black shadow-md ring-1 ring-black/10 print:min-h-0 print:p-0 print:shadow-none print:ring-0">
        {draft && <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center text-8xl font-black tracking-widest text-black/[0.06] uppercase -rotate-30 select-none">Draft</div>}

        <header className="flex items-start justify-between gap-4 border-b-2 border-foreground pb-3">
          <div className="flex flex-col gap-0.5">
            <p className="font-heading text-2xl leading-tight font-bold tracking-tight">{campusNameOf(actor)}</p>
            <p className="text-[11px] tracking-[0.2em] text-muted-foreground uppercase">Inpatient services</p>
          </div>
          <div className="flex flex-col items-end gap-1 text-right">
            <p className="font-heading text-lg font-bold tracking-wide uppercase">Discharge summary</p>
            {draft && <p className="rounded border border-destructive px-2 py-0.5 text-[10px] font-bold tracking-widest text-destructive uppercase">Draft - not approved</p>}
          </div>
        </header>

        <div className="grid grid-cols-4 border-t border-l border-foreground/30">
          <Cell label="Patient name" wide>{a.patient.fullName}</Cell>
          <Cell label="Age / sex">{ageSexText(a.patient, new Date(), { unit: "years" })}</Cell>
          <Cell label="UHID">{a.patient.uhid}</Cell>
          <Cell label="IP no.">{a.ipNo}</Cell>
          <Cell label="Mobile">{a.patient.mobileNo}</Cell>
          <Cell label="Department">{a.departmentName}</Cell>
          <Cell label="Consultant">{a.consultantDoctorName}</Cell>
          <Cell label="Date of admission">{when(a.admittedAt)}</Cell>
          <Cell label="Date of discharge">{when(d.completedAt)}</Cell>
          <Cell label="Type of discharge" wide>{[LABELS.type[d.type], d.typeNote].filter(Boolean).join(" - ")}</Cell>
          <Cell label="Admission type">{ADMISSION_LABELS.type[a.admissionType] ?? a.admissionType}</Cell>
          <Cell label="Source">{ADMISSION_LABELS.source[a.admissionSource] ?? a.admissionSource}</Cell>
          <Cell label="Admitting doctor" wide>{a.admittingDoctorName}</Cell>
          <Cell label="Provisional diagnosis" wide>{a.provisionalDiagnosis}</Cell>
        </div>

        {d.finalDiagnosis && (
          <section className="break-inside-avoid rounded-sm border-l-4 border-foreground bg-black/[0.04] px-3 py-2">
            <h2 className="text-[10px] font-bold tracking-[0.15em] uppercase">Final diagnosis</h2>
            <p className="text-[15px] font-semibold whitespace-pre-wrap">{d.finalDiagnosis}</p>
          </section>
        )}

        <Section title="Presenting complaints">{d.presentingComplaints}</Section>
        <Section title="Relevant medical history">{d.medicalHistory}</Section>
        <Section title="Clinical findings">{d.clinicalFindings}</Section>

        {results.length > 0 && (
          <section className="flex flex-col gap-1">
            <h2 className="border-b border-foreground/70 pb-0.5 text-[11px] font-bold tracking-[0.12em] uppercase">Investigation results</h2>
            <table className="w-full border-collapse text-[12px]">
              <thead>
                <tr className="bg-black/[0.05] text-left">
                  <th className="border border-foreground/30 px-2 py-1">Investigation</th>
                  <th className="border border-foreground/30 px-2 py-1">Result</th>
                  <th className="w-24 border border-foreground/30 px-2 py-1">Flag</th>
                </tr>
              </thead>
              <tbody>
                {results.map((x, i) => (
                  <tr key={i} className="break-inside-avoid align-top">
                    <td className="border border-foreground/30 px-2 py-1 font-medium">{x.name}<span className="block text-[10px] font-normal text-muted-foreground">{x.group}</span></td>
                    <td className="border border-foreground/30 px-2 py-1 whitespace-pre-wrap">{x.resultText}{x.status === "RESULTED" ? " (not yet approved)" : ""}</td>
                    <td className="border border-foreground/30 px-2 py-1">{FLAGS[x.flag] ?? x.flag}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        <Section title="Treatment provided">{d.treatmentProvided}</Section>
        {(d.proceduresPerformed || services.length > 0) && (
          <Section title="Procedures performed">
            {d.proceduresPerformed}
            {services.length > 0 && <span className="mt-1 block text-[12px] text-muted-foreground">Services recorded: {services.map((x) => `${x.name}${x.quantity > 1 ? ` x${x.quantity}` : ""}`).join(", ")}.</span>}
          </Section>
        )}
        <Section title="Hospital course" keep={false}>{d.hospitalCourse}</Section>
        <Section title="Condition at discharge">{d.conditionAtDischarge}</Section>
        <Section title="Discharge medications">{d.dischargeMedications}</Section>
        <Section title="Follow-up instructions">{d.followUp}</Section>
        <Section title="Dietary advice">{d.dietaryAdvice}</Section>
        {d.warningSigns && (
          <section className="break-inside-avoid rounded-sm border border-destructive/60 px-3 py-2">
            <h2 className="text-[11px] font-bold tracking-[0.12em] text-destructive uppercase">Warning signs - return to the hospital at once if</h2>
            <p className="text-[13px] leading-relaxed whitespace-pre-wrap">{d.warningSigns}</p>
          </section>
        )}

        <section className="mt-auto grid grid-cols-2 gap-10 pt-10 break-inside-avoid">
          <div className="flex flex-col gap-0.5 text-[12px]">
            <div className="border-t border-foreground pt-1 font-semibold">Patient / bystander signature</div>
            <span className="text-muted-foreground">Received the summary and instructions</span>
          </div>
          <div className="flex flex-col gap-0.5 text-[12px]">
            <div className="border-t border-foreground pt-1 font-semibold">{doctor ? `Dr. ${doctor.replace(/^dr\.?\s+/i, "")}` : "Treating doctor"}</div>
            <span className="text-muted-foreground">Treating doctor{d.approvedAt ? ` - approved ${when(d.approvedAt)}${d.approvedByName ? ` by ${d.approvedByName}` : ""}` : ""}</span>
          </div>
        </section>

        <footer className="flex items-center justify-between gap-2 border-t border-foreground/30 pt-2 text-[10px] text-muted-foreground">
          <span>{a.patient.fullName} - {a.ipNo}</span>
          <span>Computer-generated document</span>
          <span>Printed {when(new Date().toISOString())}</span>
        </footer>
      </article>
    </div>
  );
}
