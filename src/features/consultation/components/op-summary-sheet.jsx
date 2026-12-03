import { PrintFacts, PrintSheet } from "@/components/common/print-sheet";
import { AssessmentSummary } from "@/features/assessment/components/assessment-summary";
import { ageInYears, ageSexText } from "@/features/patient/rules/patient-normalize";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { ADMISSION_LABELS, REQUEST_SCHEDULE_LABELS } from "../constants/consultation-constants";

const dmy = (iso) => iso.split("-").reverse().join("/");
const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const dash = <span className="text-muted-foreground">—</span>;

function Section({ title, children }) {
  return (
    <section className="flex break-inside-avoid flex-col gap-1">
      <h2 className="border-b pb-0.5 text-xs font-bold tracking-widest text-muted-foreground uppercase">{title}</h2>
      {children}
    </section>
  );
}

// The OP treatment summary of one visit on an A4 sheet (on screen and printed): who, when, what was found, what was prescribed and dispensed, what was
// requested and billed, the advice and the visit charges.   doc: consultationService.opSummary()
export function OpSummarySheet({ doc, campusName, backHref, backLabel }) {
  const { visit, doctor, patient, assessment, charges, consultation: c } = doc;
  const vitals = [
    ["BP", c.bpSystolic != null && c.bpDiastolic != null ? `${c.bpSystolic}/${c.bpDiastolic} mmHg` : null],
    ["Pulse", c.pulse != null ? `${c.pulse} /min` : null],
    ["Temp", c.temperatureC != null ? `${c.temperatureC} °C` : null],
    ["SpO₂", c.spo2 != null ? `${c.spo2} %` : null],
    ["Weight", c.weightKg != null ? `${c.weightKg} kg` : null],
    ["Height", c.heightCm != null ? `${c.heightCm} cm` : null],
  ].filter(([, v]) => v !== null);

  return (
    <PrintSheet campusName={campusName} title="OP treatment summary" number={visit.visitNo} dateText={dmy(visit.visitDate)} backHref={backHref} backLabel={backLabel} canPrint={doc.canPrint}>
      <PrintFacts
        facts={[
          ["Patient", patient.fullName],
          ["UHID", patient.uhid],
          ["Age / sex", ageSexText(patient, new Date(), { unit: "years" })],
          ["Doctor", doctor?.fullName ?? visit.doctorName],
          ["Visit", `${visit.visitNo} · ${visit.sessionName}`],
          ["Seen on", c.completedAt ? when(c.completedAt) : dmy(visit.visitDate)],
        ]}
      />

      {assessment && (
        <Section title="Initial assessment (nursing)">
          <AssessmentSummary bare assessment={assessment} patient={patient} visit={{ id: visit.id, visitDate: visit.visitDate }} ageYears={patient.dateOfBirth ? ageInYears(patient.dateOfBirth) : null} />
        </Section>
      )}

      <Section title="Presenting complaint and findings">
        <p className="text-sm whitespace-pre-wrap">{c.chiefComplaint ?? dash}</p>
        {c.clinicalNotes && <p className="text-sm whitespace-pre-wrap text-muted-foreground">{c.clinicalNotes}</p>}
        {vitals.length > 0 && (
          <p className="flex flex-wrap gap-x-4 text-sm">
            {vitals.map(([k, v]) => (
              <span key={k}>
                <span className="text-muted-foreground">{k}</span> <span className="font-medium tabular-nums">{v}</span>
              </span>
            ))}
          </p>
        )}
      </Section>

      <Section title="Diagnosis">
        {c.diagnoses.length === 0 ? dash : (
          <ol className="list-decimal pl-5 text-sm">
            {c.diagnoses.map((d, i) => (
              <li key={i}>{d}</li>
            ))}
          </ol>
        )}
      </Section>

      <Section title="Medicines">
        {c.prescriptions.length === 0 ? (
          <p className="text-sm text-muted-foreground">No medicines prescribed.</p>
        ) : (
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground uppercase">
                <th className="w-6 py-1 pr-2 font-medium">#</th>
                <th className="py-1 pr-2 font-medium">Medicine</th>
                <th className="py-1 pr-2 font-medium">Dose · frequency · duration</th>
                <th className="py-1 pr-2 text-right font-medium">Prescribed</th>
                <th className="py-1 text-right font-medium">Dispensed</th>
              </tr>
            </thead>
            <tbody>
              {c.prescriptions.map((p, i) => (
                <tr key={i} className="break-inside-avoid border-b align-top">
                  <td className="py-1 pr-2 tabular-nums text-muted-foreground">{i + 1}</td>
                  <td className="py-1 pr-2 font-medium">
                    {p.medicineName}
                    {p.instructions && <span className="block text-xs font-normal text-muted-foreground">{p.instructions}</span>}
                  </td>
                  <td className="py-1 pr-2">{[p.dose, p.frequency, p.duration].filter(Boolean).join(" · ") || dash}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{p.quantity ?? dash}</td>
                  <td className="py-1 text-right tabular-nums">{p.dispensed > 0 ? p.dispensed : <span className="text-muted-foreground">Not yet</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      {[["Procedures requested", "Procedure", c.procedures], ["Investigations requested", "Investigation", c.investigations ?? []]].map(([title, noun, list]) => list.length > 0 && (
        <Section key={noun} title={title}>
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground uppercase">
                <th className="w-6 py-1 pr-2 font-medium">#</th>
                <th className="py-1 pr-2 font-medium">{noun}</th>
                <th className="py-1 pr-2 font-medium">When</th>
                <th className="py-1 pr-2 text-right font-medium">Days / sessions</th>
                <th className="py-1 text-right font-medium">Billing</th>
              </tr>
            </thead>
            <tbody>
              {list.map((p, i) => (
                <tr key={i} className="break-inside-avoid border-b align-top">
                  <td className="py-1 pr-2 tabular-nums text-muted-foreground">{i + 1}</td>
                  <td className="py-1 pr-2 font-medium">
                    {p.name}
                    {p.instructions && <span className="block text-xs font-normal text-muted-foreground">{p.instructions}</span>}
                  </td>
                  <td className="py-1 pr-2">{REQUEST_SCHEDULE_LABELS[p.schedule] ?? p.schedule}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{p.sessions ?? dash}</td>
                  <td className="py-1 text-right">{p.billNo ? <span className="font-mono text-xs">Billed {p.billNo}</span> : <span className="text-muted-foreground">Pending</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      ))}

      {c.admission && (
        <Section title="IP admission advised">
          <p className="text-sm">
            <span className="font-semibold">{ADMISSION_LABELS.type[c.admission.admissionType]}</span> · {ADMISSION_LABELS.priority[c.admission.priority]} · {ADMISSION_LABELS.bed[c.admission.bedCategory]}
            {c.admission.departmentName ? ` · ${c.admission.departmentName}` : ""}
            {c.admission.expectedStayDays ? ` · about ${c.admission.expectedStayDays} days` : ""} · {c.admission.status === "REQUESTED" ? "waiting for the IP admission desk" : c.admission.status.toLowerCase()}
          </p>
          {c.admission.provisionalDiagnosis && <p className="text-sm">Diagnosis: {c.admission.provisionalDiagnosis}</p>}
          {c.admission.reason && <p className="text-sm whitespace-pre-wrap">Reason: {c.admission.reason}</p>}
        </Section>
      )}

      {(c.advice || c.followUpDate) && (
        <Section title="Advice and follow-up">
          {c.advice && <p className="text-sm whitespace-pre-wrap">{c.advice}</p>}
          {c.followUpDate && (
            <p className="text-sm">
              <span className="font-semibold">Follow-up:</span> {dmy(c.followUpDate)}
            </p>
          )}
        </Section>
      )}

      {c.addenda.length > 0 && (
        <Section title="Addenda">
          <ul className="flex flex-col gap-1 text-sm">
            {c.addenda.map((a) => (
              <li key={a.id}>
                <span className="text-xs text-muted-foreground">
                  {when(a.createdAt)}
                  {a.createdByName ? ` · ${a.createdByName}` : ""}
                </span>
                <span className="block whitespace-pre-wrap">{a.note}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {charges && (
        <Section title="Visit charges">
          <table className="w-full border-collapse text-sm">
            <tbody>
              {Number(charges.registrationFee) > 0 && (
                <tr className="border-b">
                  <td className="py-1">Registration fee</td>
                  <td className="py-1 text-right tabular-nums">{formatRupees(charges.registrationFee)}</td>
                </tr>
              )}
              <tr className="border-b">
                <td className="py-1">Consultation fee</td>
                <td className="py-1 text-right tabular-nums">{formatRupees(charges.consultationFee)}</td>
              </tr>
              <tr className="font-semibold">
                <td className="py-1">Total</td>
                <td className="py-1 text-right tabular-nums">{formatRupees(charges.totalAmount)}</td>
              </tr>
              <tr>
                <td className="py-1 text-muted-foreground">Paid (less refunds)</td>
                <td className="py-1 text-right tabular-nums">{formatRupees(charges.heldAmount)}</td>
              </tr>
              {!charges.cancelled && Number(charges.balance) > 0 && (
                <tr className="font-semibold">
                  <td className="py-1">Balance due</td>
                  <td className="py-1 text-right tabular-nums">{formatRupees(charges.balance)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </Section>
      )}

      <div className="mt-6 ml-auto flex w-64 flex-col items-center gap-0.5 border-t pt-2 text-center text-sm">
        <span className="font-medium">{doctor?.fullName ?? visit.doctorName}</span>
        {doctor?.qualification && <span className="text-xs text-muted-foreground">{doctor.qualification}</span>}
        {doctor?.registrationNo && <span className="text-xs text-muted-foreground">Reg. no. {doctor.registrationNo}</span>}
      </div>
    </PrintSheet>
  );
}
