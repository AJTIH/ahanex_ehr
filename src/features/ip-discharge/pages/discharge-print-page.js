import { forbidden, notFound } from "next/navigation";
import { PrintFacts, PrintSheet } from "@/components/common/print-sheet";
import { holdsAnywhere, requireUser } from "@/lib/auth";
import { campusNameOf } from "@/lib/print/campus-name";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { LABELS as ADMISSION_LABELS } from "@/features/ip-admission/constants/ip-admission-constants";
import { ipDischargeService } from "@/features/ip-discharge/services/ipDischargeService";
import { LABELS, paths } from "../constants/discharge-constants";

export const metadata = { title: "Discharge summary — Ahanex" };

const when = (iso) => (iso ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) : null);
const FLAGS = { NORMAL: "Normal", ABNORMAL: "Abnormal", CRITICAL: "Critical" };

function Section({ n, title, children }) {
  if (!children) return null;
  return (
    <section className="flex flex-col gap-1 break-inside-avoid">
      <h2 className="text-sm font-semibold">{n}. {title}</h2>
      <div className="text-sm whitespace-pre-wrap">{children}</div>
    </section>
  );
}

// The discharge summary on paper: the seventeen sections of the design. The doctor's own sections come from the discharge; the patient, the admission, the
// investigation results and the procedures come from the record.
export default async function DischargePrintPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  if (!holdsAnywhere(actor, "IP.DISCHARGE.PRINT")) forbidden();
  let r;
  try {
    r = await ipDischargeService.printDocument(actor, id);
  } catch (error) {
    if (error?.code === "ADMISSION_NOT_FOUND" || error?.code === "IP_DISCHARGE_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { admission: a, discharge: d, results, services } = r;
  const draft = d.status === "INITIATED";

  return (
    <PrintSheet campusName={campusNameOf(actor)} title="Discharge summary" number={a.ipNo} dateText={when(d.completedAt ?? d.initiatedAt)} backHref={paths.admission(a.id)} backLabel="Back to the discharge" status={draft ? "Draft" : null}>
      <section className="flex flex-col gap-1">
        <h2 className="text-sm font-semibold">1. Patient details</h2>
        <PrintFacts facts={[["Patient", a.patient.fullName], ["UHID", a.patient.uhid], ["Age / sex", ageSexText(a.patient, new Date(), { unit: "years" })], ["Mobile", a.patient.mobileNo]]} />
      </section>
      <section className="flex flex-col gap-1">
        <h2 className="text-sm font-semibold">2. Admission details</h2>
        <PrintFacts facts={[["IP no.", a.ipNo], ["Admitted on", when(a.admittedAt)], ["Type / source", `${ADMISSION_LABELS.type[a.admissionType] ?? a.admissionType} / ${ADMISSION_LABELS.source[a.admissionSource] ?? a.admissionSource}`], ["Department", a.departmentName], ["Admitting doctor", a.admittingDoctorName], ["Consultant", a.consultantDoctorName], ["Provisional diagnosis", a.provisionalDiagnosis]]} />
      </section>
      <section className="flex flex-col gap-1">
        <h2 className="text-sm font-semibold">3. Discharge details</h2>
        <PrintFacts facts={[["Type", LABELS.type[d.type]], ["Detail", d.typeNote], ["Discharged on", when(d.completedAt)], ["Treating doctor", d.doctorName]]} />
      </section>
      <Section n={4} title="Final diagnosis">{d.finalDiagnosis}</Section>
      <Section n={5} title="Presenting complaints">{d.presentingComplaints}</Section>
      <Section n={6} title="Relevant medical history">{d.medicalHistory}</Section>
      <Section n={7} title="Clinical findings">{d.clinicalFindings}</Section>
      {results.length > 0 && (
        <section className="flex flex-col gap-1 break-inside-avoid">
          <h2 className="text-sm font-semibold">8. Investigation results</h2>
          <ul className="flex flex-col gap-1 text-sm">
            {results.map((x, i) => (
              <li key={i}>
                <span className="font-medium">{x.name}</span> <span className="text-muted-foreground">({x.group}, {FLAGS[x.flag] ?? x.flag}{x.status === "RESULTED" ? ", not yet approved" : ""})</span>
                <span className="block whitespace-pre-wrap">{x.resultText}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Section n={9} title="Treatment provided">{d.treatmentProvided}</Section>
      {(d.proceduresPerformed || services.length > 0) && (
        <section className="flex flex-col gap-1 break-inside-avoid">
          <h2 className="text-sm font-semibold">10. Procedures performed</h2>
          {d.proceduresPerformed && <p className="text-sm whitespace-pre-wrap">{d.proceduresPerformed}</p>}
          {services.length > 0 && <p className="text-sm text-muted-foreground">Services recorded: {services.map((s) => `${s.name}${s.quantity > 1 ? ` ×${s.quantity}` : ""}`).join(", ")}.</p>}
        </section>
      )}
      <Section n={11} title="Hospital course">{d.hospitalCourse}</Section>
      <Section n={12} title="Condition at discharge">{d.conditionAtDischarge}</Section>
      <Section n={13} title="Discharge medications">{d.dischargeMedications}</Section>
      <Section n={14} title="Follow-up instructions">{d.followUp}</Section>
      <Section n={15} title="Dietary advice">{d.dietaryAdvice}</Section>
      <Section n={16} title="Warning signs and emergency instructions">{d.warningSigns}</Section>
      <section className="mt-6 flex flex-col gap-1 break-inside-avoid">
        <h2 className="text-sm font-semibold">17. Treating doctor</h2>
        <p className="text-sm">{d.doctorName ?? a.consultantDoctorName}{d.approvedAt ? ` · approved ${when(d.approvedAt)} by ${d.approvedByName}` : ""}</p>
        <div className="mt-8 w-56 border-t pt-1 text-xs text-muted-foreground">Signature</div>
      </section>
    </PrintSheet>
  );
}
